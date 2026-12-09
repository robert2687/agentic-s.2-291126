# Foundry Coding Agent

A C# coding agent backed by the model configured in your Microsoft Foundry project. Ask it to explain a codebase, make a focused change, or investigate a failing build. In local workspace mode it can list files, search text, read files, create files, and replace a uniquely matched block of text.

## Run locally

You need the [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0), Python 3 for the terminal client, and a Foundry project with a deployed model. Sign in with an Azure identity that can use the project, for example with `az login`.

From this directory, set the project endpoint, deployment name, and workspace, then start the server.

```bash
export FOUNDRY_PROJECT_ENDPOINT='<Foundry project endpoint>'
export AZURE_AI_MODEL_DEPLOYMENT_NAME='<model deployment name>'
export CODING_AGENT_WORKSPACE="$PWD"

cd src/hello-world-dotnet-agent-framework
dotnet run --project hello-world.csproj
```

Set `CODING_AGENT_WORKSPACE` to an absolute path to work on another checkout. The Web API listens on loopback in workspace mode. Use a checkout you intend to share with your configured Foundry model, since file contents can be included in model requests.

In a second terminal, from the directory containing this README:

```bash
python3 chat.py
```

Start with **“Read AGENTS.md and explain how this project starts the agent.”** Then ask for a small change to try the editing tools. Use `/new` to start a fresh conversation or `/exit` to quit. For a single request, pass a prompt to `python3 chat.py`.

You can also use the existing VS Code **Debug Local Agent HTTP Server** configuration. Open this directory as the workspace and set the Foundry endpoint and model in `src/hello-world-dotnet-agent-framework/.env` or in VS Code’s environment. Open the Agent Inspector when the server starts.

### Let the agent run a check

Before starting the server, optionally set `CODING_AGENT_VERIFY_COMMAND` to a JSON array containing a program and its arguments. The command runs from the selected workspace. For example, to let the agent build this project:

```bash
export CODING_AGENT_VERIFY_COMMAND='["dotnet","build","src/hello-world-dotnet-agent-framework/hello-world.csproj"]'
```

Configure verification only for a trusted checkout. Build and test commands execute project code with your account’s permissions. The agent can request the configured command; it has no general-purpose shell tool.

## Azure hosting

The existing `azure.yaml` describes the Foundry hosted agent and its model deployment. The hosted instance provides coding help using the content supplied in requests. Workspace tools are available only in the local server. Follow the [Foundry hosted deployment guide](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/deploy-hosted-agent) to deploy an updated container.
