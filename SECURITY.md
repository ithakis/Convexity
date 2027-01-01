# Security

## Reporting a vulnerability

Please report security issues privately via GitHub's
[private vulnerability reporting](https://github.com/ithakis/Convexity/security/advisories/new)
rather than a public issue. You will get a reply as soon as possible.

## What Convexity does and does not do

- **Runs locally.** The server binds to `127.0.0.1` only; it is not reachable
  from other machines. There are no accounts, logins or cloud storage.
- **Your data stays on your machine.** Portfolios, watchlists, optimizer runs
  and the news cache are plain JSON files in your user data folder
  (`~/Library/Application Support/Convexity/` on macOS, `%APPDATA%\Convexity\`
  on Windows, `~/.local/share/convexity/` on Linux), outside this repository,
  and never uploaded anywhere.
- **Outbound network calls** go only to: Yahoo Finance (prices, via
  `yfinance`), Finnhub (company news, optional), NVIDIA NIM (the News read,
  optional), the KaTeX CDN (formula rendering in the help text), and this
  repository's GitHub Releases (the one-time model download, the daily
  reference pack and the weekly symbol pack; both packs can be switched off
  in Settings), and for company searches that ask the AI, Tavily (a web search:
  it receives words from your search) and one download of company descriptions
  from raw.githubusercontent.com. None of them receives anything about your
  holdings.
- **API keys** are read from environment variables or `config.json` in the
  data folder. They are sent only to
  their own provider and are never logged or exposed by the app's API.

## Supported versions

Only the latest release receives fixes.
