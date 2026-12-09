using System.ComponentModel;
using System.Diagnostics;
using System.Text;
using Microsoft.Extensions.AI;

namespace HelloWorld;

internal sealed class WorkspaceTools
{
    private const int MaxFileBytes = 256 * 1024;
    private const int MaxOutputChars = 16_000;
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private static readonly HashSet<string> ExcludedNames = new(StringComparer.OrdinalIgnoreCase)
    {
        ".git", ".azure", ".aws", ".ssh", ".codex", ".agents", "node_modules",
        "bin", "obj", "dist", "coverage", ".venv", "__pycache__", ".DS_Store",
        ".npmrc", ".pypirc", "credentials", "secrets.json",
    };

    private readonly string _root;
    private readonly string[]? _verificationCommand;
    private readonly object _editLock = new();

    public WorkspaceTools(string root, string[]? verificationCommand)
    {
        _root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        if (!Directory.Exists(_root) || Path.GetPathRoot(_root) == _root)
            throw new ArgumentException("Select an existing project directory for CODING_AGENT_WORKSPACE.");

        _verificationCommand = verificationCommand;
    }

    public IEnumerable<AITool> GetTools()
    {
        yield return AIFunctionFactory.Create(ListDirectory, "list_directory");
        yield return AIFunctionFactory.Create(SearchText, "search_text");
        yield return AIFunctionFactory.Create(ReadFile, "read_file");
        yield return AIFunctionFactory.Create(ReplaceText, "replace_text");
        yield return AIFunctionFactory.Create(CreateFile, "create_file");
        if (_verificationCommand is not null)
            yield return AIFunctionFactory.Create(RunVerificationAsync, "run_verification");
    }

    [Description("List up to 100 entries in a workspace directory. Use '.' for the root.")]
    public string ListDirectory(string directory = ".") => Try(() =>
    {
        string[] entries = Entries(Resolve(directory))
            .Select(entry => entry.Name + (entry is DirectoryInfo ? "/" : ""))
            .Take(101)
            .ToArray();
        return entries.Length == 0 ? "(empty)" : FormatResults(entries, 100);
    });

    [Description("Search for case-insensitive literal text in a workspace directory. Returns matching paths and line numbers. Use '.' for the root.")]
    public string SearchText(string query, string directory = ".") => Try(() =>
    {
        if (string.IsNullOrWhiteSpace(query) || query.Length > 300)
            return "Error: supply a query between 1 and 300 characters.";

        var matches = new List<string>();
        var pending = new Stack<string>();
        pending.Push(Resolve(directory));
        int scanned = 0;
        const int scanLimit = 2000;
        while (pending.TryPop(out string? current))
        {
            foreach (FileSystemInfo entry in Entries(current))
            {
                if (++scanned > scanLimit)
                    return FormatResults(matches, 50) + "\nSearch scanned 2000 entries. Narrow the directory to continue.";

                if (entry is DirectoryInfo)
                {
                    pending.Push(entry.FullName);
                    continue;
                }

                string text;
                try
                {
                    text = ReadText(entry.FullName, out _);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException)
                {
                    continue;
                }

                using var reader = new StringReader(text);
                int lineNumber = 0;
                while (reader.ReadLine() is { } line)
                {
                    lineNumber++;
                    int match = line.IndexOf(query, StringComparison.OrdinalIgnoreCase);
                    if (match < 0)
                        continue;

                    int start = Math.Max(0, match - 60);
                    string snippet = line.Substring(start, Math.Min(240, line.Length - start));
                    matches.Add($"{Path.GetRelativePath(_root, entry.FullName)}:{lineNumber}: {snippet}");
                    if (matches.Count > 50)
                        return FormatResults(matches, 50);
                }
            }
        }

        return matches.Count == 0 ? "No matches." : FormatResults(matches, 50);
    });

    [Description("Read workspace UTF-8 text. Offset is a zero-based character index. Output includes the next offset when more text is available.")]
    public string ReadFile(string path, int offset = 0) => Try(() =>
    {
        string text = ReadText(Resolve(path), out _);
        if (offset < 0 || offset > text.Length)
            return $"Error: offset must be between 0 and {text.Length}.";

        int end = Math.Min(offset + MaxOutputChars, text.Length);
        if (end < text.Length && char.IsHighSurrogate(text[end - 1]))
            end--;

        string chunk = text[offset..end];
        return end < text.Length ? $"{chunk}\n[More text at offset {end}]" : chunk;
    });

    [Description("Replace one exact occurrence of oldText in an existing UTF-8 file. Read the file first. Include enough context to identify a unique occurrence.")]
    public string ReplaceText(string path, string oldText, string newText) => Try(() =>
    {
        if (string.IsNullOrEmpty(oldText))
            return "Error: oldText must contain the text to replace.";

        lock (_editLock)
        {
            string target = Resolve(path);
            string original = ReadText(target, out bool hasBom);
            int position = original.IndexOf(oldText, StringComparison.Ordinal);
            if (position < 0 || original.IndexOf(oldText, position + 1, StringComparison.Ordinal) >= 0)
                return "Error: oldText must match exactly once. Read the current file and include unique context.";

            string updated = original[..position] + newText + original[(position + oldText.Length)..];
            Save(target, updated, hasBom, overwrite: true);
            return $"Updated {path}.";
        }
    });

    [Description("Create a UTF-8 file inside the workspace. Its parent directory must exist. Existing files are preserved.")]
    public string CreateFile(string path, string content) => Try(() =>
    {
        lock (_editLock)
        {
            Save(Resolve(path), content, hasBom: false, overwrite: false);
            return $"Created {path}.";
        }
    });

    [Description("Run the verification command preconfigured by the workspace owner. Returns the exit code and bounded test or build output.")]
    public async Task<string> RunVerificationAsync(CancellationToken cancellationToken)
    {
        if (_verificationCommand is null)
            return "Error: no verification command is configured.";

        var startInfo = new ProcessStartInfo
        {
            FileName = _verificationCommand[0],
            WorkingDirectory = _root,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true,
            UseShellExecute = false,
        };
        foreach (string argument in _verificationCommand.Skip(1))
            startInfo.ArgumentList.Add(argument);

        using var process = new Process { StartInfo = startInfo };
        try
        {
            process.Start();
        }
        catch (Win32Exception)
        {
            return "Error: could not start the configured verification command.";
        }

        process.StandardInput.Close();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromMinutes(2));
        try
        {
            Task<string> output = CaptureAsync(process.StandardOutput, timeout.Token);
            Task<string> errors = CaptureAsync(process.StandardError, timeout.Token);
            await Task.WhenAll(process.WaitForExitAsync(timeout.Token), output, errors);
            return $"Exit code: {process.ExitCode}\n{await output}\n{await errors}".TrimEnd();
        }
        catch (OperationCanceledException)
        {
            try
            {
                process.Kill(entireProcessTree: true);
            }
            catch (InvalidOperationException)
            {
                // The command can exit while the timeout is being handled.
            }

            cancellationToken.ThrowIfCancellationRequested();
            return "Error: verification timed out after two minutes.";
        }
    }

    private string Resolve(string path)
    {
        if (path == ".")
            return _root;
        if (string.IsNullOrWhiteSpace(path) || Path.IsPathRooted(path) || path.Contains('\\') || path.Contains(':'))
            throw new ArgumentException("Use a workspace-relative path with '/' separators.");

        string current = _root;
        foreach (string part in path.Split('/'))
        {
            if (part is "" or "." or ".." || IsExcluded(part))
                throw new ArgumentException("The path contains an unavailable workspace entry.");

            current = Path.Combine(current, part);
            var entry = new FileInfo(current);
            if (entry.LinkTarget is not null || IsLink(entry.Attributes))
                throw new ArgumentException("Symbolic links and reparse points are unavailable.");
        }

        return current;
    }

    private static IEnumerable<FileSystemInfo> Entries(string directory) =>
        new DirectoryInfo(directory).EnumerateFileSystemInfos()
            .Where(entry => !IsExcluded(entry.Name) && !IsLink(entry.Attributes));

    private static bool IsLink(FileAttributes attributes) =>
        attributes != (FileAttributes)(-1) && (attributes & FileAttributes.ReparsePoint) != 0;

    private static bool IsExcluded(string name) =>
        ExcludedNames.Contains(name) ||
        name.StartsWith(".env", StringComparison.OrdinalIgnoreCase) ||
        name.EndsWith(".pem", StringComparison.OrdinalIgnoreCase) ||
        name.EndsWith(".pfx", StringComparison.OrdinalIgnoreCase) ||
        name.EndsWith(".key", StringComparison.OrdinalIgnoreCase);

    private static string ReadText(string path, out bool hasBom)
    {
        long length = new FileInfo(path).Length;
        if (length > MaxFileBytes)
            throw new ArgumentException("Files over 256 KiB are unavailable.");

        hasBom = false;
        if (length == 0)
            return "";

        using var stream = File.OpenRead(path);
        var bytes = new byte[(int)length];
        stream.ReadExactly(bytes);
        ReadOnlySpan<byte> content = bytes;
        hasBom = content.StartsWith(new byte[] { 0xEF, 0xBB, 0xBF });
        if (hasBom)
            content = content[3..];
        if (content.Contains((byte)0))
            throw new ArgumentException("The file is unavailable as UTF-8 text.");
        return Utf8.GetString(content);
    }

    private static void Save(string target, string content, bool hasBom, bool overwrite)
    {
        var encoding = new UTF8Encoding(hasBom, true);
        if (encoding.GetByteCount(content) + encoding.GetPreamble().Length > MaxFileBytes || content.Contains('\0'))
            throw new ArgumentException("Supply UTF-8 text under 256 KiB.");

        string temporary = Path.Combine(Path.GetDirectoryName(target)!, $".agent-{Guid.NewGuid():N}.tmp");
        try
        {
            using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write))
            using (var writer = new StreamWriter(stream, encoding))
                writer.Write(content);

            if (overwrite && !OperatingSystem.IsWindows())
                File.SetUnixFileMode(temporary, File.GetUnixFileMode(target));
            File.Move(temporary, target, overwrite);
        }
        finally
        {
            File.Delete(temporary);
        }
    }

    private static string Try(Func<string> operation)
    {
        try
        {
            return operation();
        }
        catch (ArgumentException ex) when (ex is not DecoderFallbackException and not EncoderFallbackException)
        {
            return $"Error: {ex.Message}";
        }
        catch (IOException)
        {
            return "Error: the workspace path is missing, incompatible with this operation, or in use.";
        }
        catch (UnauthorizedAccessException)
        {
            return "Error: the workspace path cannot be accessed.";
        }
        catch (Exception ex) when (ex is DecoderFallbackException or EncoderFallbackException)
        {
            return "Error: the file content must be valid UTF-8 text.";
        }
    }

    private static string FormatResults(IReadOnlyCollection<string> results, int limit) =>
        string.Join('\n', results.Take(limit)) + (results.Count > limit ? "\n[More results. Narrow the directory or query.]" : "");

    private static async Task<string> CaptureAsync(StreamReader reader, CancellationToken cancellationToken)
    {
        var output = new StringBuilder();
        var buffer = new char[2048];
        bool truncated = false;
        int read;
        while ((read = await reader.ReadAsync(buffer.AsMemory(), cancellationToken)) > 0)
        {
            int count = Math.Min(read, MaxOutputChars - output.Length);
            output.Append(buffer, 0, count);
            truncated |= count < read;
        }

        return output.ToString() + (truncated ? "\n[Output truncated.]" : "");
    }
}
