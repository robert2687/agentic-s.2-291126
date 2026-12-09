/** Decode SSE records incrementally, including CRLF and frames split across chunks. */
export async function* readServerEvents(response: Response) {
  if (!response.body) throw new Error('Provider returned an empty stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? '';
      if (done && buffer.trim()) frames.push(buffer);
      for (const frame of frames) {
        const data = frame.split(/\r?\n/).flatMap((line) =>
          line.startsWith('data:') ? [line.slice(5).trimStart()] : []
        ).join('\n');
        if (data === '[DONE]') return;
        if (data) yield JSON.parse(data);
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
