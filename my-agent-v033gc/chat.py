#!/usr/bin/env python3
"""Talk to the local Foundry coding agent from a terminal."""

import argparse
import json
import urllib.error
import urllib.request


def send(endpoint, prompt, previous_id):
    payload = {"input": prompt, "stream": False}
    if previous_id:
        payload["previous_response_id"] = previous_id
    request = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=300) as response:
        result = json.load(response)
    if result.get("status") != "completed":
        detail = result.get("error") or result.get("incomplete_details") or result.get("status")
        raise ValueError(f"Agent response did not complete ({detail}).")

    text = [
        part.get("text") or part.get("refusal")
        for item in result.get("output", [])
        if item.get("type") == "message"
        for part in item.get("content", [])
        if part.get("type") in {"output_text", "refusal"}
    ]
    return result.get("id"), "\n".join(part for part in text if part)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prompt", nargs="?", help="Send one prompt and exit.")
    parser.add_argument("--port", type=int, default=8088, help="Local agent port.")
    args = parser.parse_args()
    endpoint = f"http://127.0.0.1:{args.port}/responses"
    previous_id = None

    if args.prompt is None:
        print("Foundry coding agent. /new starts a fresh conversation. /exit quits.")
    while True:
        try:
            prompt = args.prompt if args.prompt is not None else input("\nYou > ").strip()
            if prompt == "/exit":
                return 0
            if prompt == "/new":
                previous_id = None
            elif prompt:
                previous_id, reply = send(endpoint, prompt, previous_id)
                print(reply or "(Agent completed without a text reply.)")
        except (EOFError, KeyboardInterrupt):
            print()
            return 0
        except urllib.error.HTTPError as error:
            print(f"Agent returned HTTP {error.code}. Check the server log for details.")
            if args.prompt is not None:
                return 1
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            print(f"Agent request failed. {error}")
            if args.prompt is not None:
                return 1
        if args.prompt is not None:
            return 0


if __name__ == "__main__":
    raise SystemExit(main())
