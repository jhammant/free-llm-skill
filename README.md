# free-llm

**Every free LLM tier is too small to be useful on its own.** Groq lists
100 requests a day for each model. OpenRouter, reportedly 50. Gemini's numbers
aren't published any more. Individually they're toys — so you end up either
paying, or hand-rolling key rotation and getting your accounts banned for it.

`free-llm` pools them behind **one local OpenAI-compatible endpoint** and
schedules requests so no provider's published limit is ever exceeded. One honest
key per provider, no multi-accounting, no signup automation.

```bash
$ free-llm check
✓ openrouter   339 models   151ms   budget 50/50 today   working
○ groq         GROQ_API_KEY unset — skipped

$ free-llm probe openrouter
✓ no 429 at or below 21 requests; observed RPM 20
```

## Install

You need Node 18 or newer. There is nothing else to install and no repository to
clone.

```sh
npm install -g --allow-remote=root https://github.com/jhammant/free-llm-skill/archive/refs/heads/main.tar.gz
free-llm check
```

npm 12 and later need `--allow-remote=root` to install from a web address.

`check` lists every provider and skips the ones you have no key for yet. Add a
key. This opens the key page and tests the key you paste, but does not save it:

```sh
free-llm add groq
```

Then give the key to this terminal window. Run this line, paste the key and press
Enter. Nothing shows as you paste, and the key stays out of your shell history:

```sh
read -rs GROQ_API_KEY && export GROQ_API_KEY
```

That lasts until you close the window. To keep the key for later, open your shell
profile (`~/.zshrc` on a Mac) in an editor and add
`export GROQ_API_KEY='<your key>'` there. Don't type that line at the prompt.

Now start the proxy:

```sh
free-llm check
free-llm serve
```

The proxy is now at `http://127.0.0.1:8080/v1`. [Configuration](#configuration)
lists the other providers. Read the notes there before you add one or start a long
run: Groq's limits have dropped, some providers need an extra step, and OpenRouter
can charge an account that has credit. Run the install line again to update.

### Use it as a Claude Code skill

The skill teaches Claude Code when to use the free pool and how to check its
budget. Install `free-llm` as above. If you already have a skill called
`free-llm`, move it aside, because this replaces it. If that folder is a link to a
checkout, remove the link first with `rm ~/.claude/skills/free-llm`, or the copy
overwrites the file in the checkout. Then copy the skill into place:

```sh
mkdir -p ~/.claude/skills/free-llm
cp "$(npm root -g)/free-llm-skill/skill/SKILL.md" ~/.claude/skills/free-llm/
```

Start a new Claude Code session and type `/free-llm`, or ask it to run a batch
job on free models.

### Use it as a Codex skill

It is the same file in a different folder, and again it replaces any skill already
there. This README used to suggest linking the folder to a checkout. If you did
that, remove the link first with `rm ~/.agents/skills/free-llm`, or the copy
overwrites the file in the checkout.

```sh
mkdir -p ~/.agents/skills/free-llm
cp "$(npm root -g)/free-llm-skill/skill/SKILL.md" ~/.agents/skills/free-llm/
```

Start a new Codex conversation and type `$free-llm`.

After updating `free-llm`, copy the skill again.

## How it works

```mermaid
flowchart LR
  A[your code<br/>local-llm · route · anything] --> B[free-llm :8080<br/>OpenAI-compatible]
  B --> C{token buckets<br/>rpm · rpd · tpm}
  C -->|has budget| D[pick provider<br/>spread the load]
  C -->|pool empty| E[429 + Retry-After<br/>never queue, never overshoot]
  D --> F[OpenRouter]
  D --> G[Groq]
  D --> H[NVIDIA NIM]
  D --> I[Cloudflare · GitHub · …]
  F & G & H & I --> J[response +<br/>x-free-llm-provider]
```

It is deliberately **a proxy, not another CLI**. Point anything that speaks
OpenAI at it — including [`local-llm-skill`](https://github.com/jhammant/local-llm-skill),
which consumes it as one config line.

**Published limits are unreliable, so measure them.** `free-llm probe` ramps to
the first 429 and records the real ceiling, which then overrides config. It
never probes a *daily* limit — discovering an RPD cap means burning a day's
allowance to learn a number.

A realistic aggregate is **roughly 60–150 requests/minute** across five free
tiers: good for overnight batch, not real-time scale. That is an estimate, not a
measurement. Daily caps bind long before per-minute ones, so plan around the
daily budget, not the RPM sum.

## Commands

The server binds to `127.0.0.1:8080` by default:

```text
free-llm serve [--port 8080] [--host 127.0.0.1]
free-llm status [--json]
free-llm models [--free-only] [--provider <id>] [--json]
free-llm log [--limit n] [--json]
free-llm check [--json]
free-llm add <provider> [--no-open] [--json]
free-llm add --all [--no-open] [--json]
free-llm probe <provider> [--dry-run] [--json]
free-llm doctor [provider] [--json]
```

An explicit non-loopback `--host` prints a warning. This process holds provider
API keys; do not expose it to a network without adding your own authentication
and transport security.

Point `local-llm` at the proxy as a generic OpenAI-compatible endpoint:

```json
{
  "id": "free",
  "kind": "openai",
  "baseUrl": "http://127.0.0.1:8080/v1"
}
```

`free-llm` deliberately has no `ask` or `batch` commands. `local-llm` already
provides those workflows.

## OpenAI-compatible API

- `POST /v1/chat/completions` supports streaming and non-streaming responses.
- `POST /v1/embeddings` uses providers configured to support embeddings.
- `GET /v1/models` lists usable aliases and configured concrete models.
- `GET /healthz` reports liveness and every provider's current budget.

Request fields are passed through unchanged except that a logical alias is
replaced with its concrete provider model. Fields such as `reasoning_effort`,
`tools`, `tool_choice`, and `response_format` are not filtered.

Every response has `x-free-llm-provider` and `x-free-llm-model` headers. For
inference responses these identify the provider and concrete model that
produced the response. `free-llm log` persists recent request attribution,
latency, status, and outcome under `~/.local/state/free-llm/requests.jsonl`.

## Configuration

The registry is `~/.config/free-llm/providers.json`. Until that file exists, all
the built-in providers below are used. `free-llm add` creates it, and from then on
only the providers in the file are used. Providers whose named environment
variable is unset are skipped.

These are the built-in limits. A plain number was confirmed in the provider's own
documentation on 27 July 2026. **Unverified** means it was not confirmed there.
**Assumed** means the provider publishes no figure, so this is a cautious guess.

| Provider | Name for `free-llm add` | Key environment variable | RPM | RPD | TPM |
|---|---|---|---:|---:|---:|
| GroqCloud | `groq` | `GROQ_API_KEY` | 30 | 1,000 | 6,000 (unverified) |
| NVIDIA NIM | `nvidia` | `NVIDIA_API_KEY` | 40 (unverified) | 100 (assumed) | — |
| OpenRouter | `openrouter` | `OPENROUTER_API_KEY` | 20 (unverified) | 50 (unverified) | — |
| Cloudflare Workers AI | `cloudflare` | `CLOUDFLARE_API_TOKEN` | 300 | 10,000 (unverified) | — |
| GitHub Models | `github-models` | `GITHUB_TOKEN` | 15 | 150 | 8 (unverified) |
| Google AI Studio | `gemini` | `GOOGLE_AI_API_KEY` | 5 (assumed) | 100 (assumed) | — |
| Z.AI / Zhipu GLM | `zai` | `ZAI_API_KEY` | 5 (assumed) | 100 (assumed) | — |
| ModelScope | `modelscope` | `MODELSCOPE_API_KEY` | 5 (assumed) | 2,000 | — |
| SambaNova Cloud | `sambanova` | `SAMBANOVA_API_KEY` | 20 (unverified) | 20 (unverified) | 200,000 (unverified) |
| OVHcloud AI Endpoints | `ovh` | `OVH_API_KEY` | 2 | 100 (assumed) | — |
| Mistral La Plateforme | `mistral` | `MISTRAL_API_KEY` | 60 (unverified) | 100 (assumed) | 1 (unverified) |

- **Groq:** on 22 December 2026 its page listed lower limits than the built-in
  ones: 10 RPM, 100 RPD and 8,000 TPM for its main chat models. After
  `free-llm add groq`, change `limits` in the registry to match.
- **OpenRouter:** write this entry by hand, as in the example below. `free-llm add`
  sends a one-token test request to a model that may be paid, then saves that model
  as `cheap-fast`. To stay on free models you need both settings:
  `"models": ["*:free"]`, and a current `:free` model in
  `aliases.cheap-fast.openrouter`, because an alias ignores the `models` list. If
  you have already run `add`, change both. Free models come and go;
  `free-llm models --provider openrouter --free-only` lists the current ones.
- **Cloudflare:** write this entry by hand too. `free-llm add` cannot test the key
  without your account id, so it saves nothing. Set `baseUrl` to
  `https://api.cloudflare.com/client/v4/accounts/<account id>/ai/v1`. The free
  allowance is [10,000 Neurons a day](https://developers.cloudflare.com/workers-ai/platform/pricing/),
  a unit of compute rather than requests. The built-in 10,000 requests a day is not
  a Cloudflare limit, and the Neurons can run out long before it. The Workers Paid
  plan charges for use above the allowance, so set a much lower `rpd` there.
- **GitHub Models and Mistral:** the built-in TPM is too small for any request to
  fit. Set `tpm` to your account's figure, or to `null` if it has none.
- **Accounts with credit or a card:** whichever provider you add, check that the
  `cheap-fast` model saved in the registry is one you get for free.
- **Key pages:** `free-llm add` opens the key page for Groq and Mistral. For the
  rest, apart from OpenRouter and Cloudflare, create a key on the provider's site
  and run `free-llm add <name> --no-open`.

An example registry:

```json
{
  "providers": [
    {
      "id": "openrouter",
      "provider": "openrouter",
      "baseUrl": "https://openrouter.ai/api/v1",
      "apiKeyEnv": "OPENROUTER_API_KEY",
      "limits": { "rpm": 20, "rpd": 50, "tpm": null },
      "models": ["*:free"],
      "supportsEmbeddings": false
    },
    {
      "id": "groq",
      "provider": "groq",
      "baseUrl": "https://api.groq.com/openai/v1",
      "apiKeyEnv": "GROQ_API_KEY",
      "limits": { "rpm": 10, "rpd": 100, "tpm": 8000 },
      "models": ["openai/gpt-oss-20b"],
      "supportsEmbeddings": false
    }
  ],
  "aliases": {
    "cheap-fast": {
      "openrouter": "google/gemma-4-31b-it:free",
      "groq": "openai/gpt-oss-20b"
    }
  }
}
```

`id` identifies one configured entry. `provider` identifies the underlying
service, so legitimate keys from different organizations can use distinct ids
and the same provider name. An alias may map either an entry id or a provider
name to a concrete model.

API keys are read only from `apiKeyEnv`. An inline `apiKey` or `apiKeys` field
is rejected. Keys are never written to state, logs, errors, health output, or
JSON CLI output.

Provider limits change, differ by model, and can be account-specific. The
built-in limits are starting points, not a substitute for the limits displayed
for your account. Check and update them before a long run:

- [OpenRouter free-model limits](https://openrouter.ai/docs/faq)
- [Groq rate limits](https://console.groq.com/docs/rate-limits)
- [Google Gemini API rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
- [Mistral usage and limits](https://docs.mistral.ai/admin/billing-usage/usage-limits)

The [provider research](research/providers-kimi.md) has the notes behind each
figure. Cerebras is not built in because its free tier became a trial that needs a
payment method.

## Guided onboarding and health

`free-llm add <provider>` opens that provider's API-key page, then waits for the
human to create and paste a key. It does not automate sign-up, account creation,
CAPTCHAs, or key generation. Use `--no-open` on a headless machine. Key input is
hidden on a terminal or read from stdin; keys are never accepted as command-line
arguments.

After one cheap validation completion, `add` stores only the environment
variable name in the `0600` registry and prints an `export` template. Put the
key in the named environment variable yourself. `add --all` saves each
successfully validated provider atomically, so an interruption can be resumed
without losing earlier work. It includes OpenRouter, which can
[charge an account that has credit](#configuration); press Enter to skip a
provider.

`free-llm probe <provider>` carefully measures RPM with one-token completions.
It ramps gradually, stops on the first 429, honors `Retry-After`, and has a hard
ceiling of one request above the configured RPM. `--dry-run` sends no requests
and shows the maximum request and token cost. Probe never tries to exhaust a
daily allowance. Daily caps are inferred only from 429s encountered during
normal proxy use.

Observed limits are timestamped in
`~/.local/state/free-llm/observed-limits.json`. They override published limits
for scheduling; `free-llm status` shows configured, observed, and effective
values together so drift remains visible.

`free-llm check` makes one short, parallel request per configured provider and
reports four distinct states: working, broken, throttled, and unconfigured. A
429 is normal throttling and does not make the command fail. The exit status is
non-zero only if a configured provider is genuinely broken.

`free-llm doctor [provider]` correlates the most recent 100 request-log entries,
shows the last redacted failure, highlights limit drift and success rates below
90%, and gives a concrete next action. Its text and JSON output, like `check`,
are safe to paste into an issue without exposing configured keys.

## Scheduling and failure behavior

Each provider has independent RPM, RPD, and TPM token buckets. A request is
eligible only when every configured bucket can pay its cost. Selection combines
least-recent use with remaining-budget fraction, preventing a first provider
from being drained while peers sit idle. Bucket state is atomically persisted
to `~/.local/state/free-llm/buckets.json`; an unreadable state file fails closed
instead of resetting daily usage.

TPM admission counts the full JSON input byte length as a conservative token
upper bound and adds the caller's declared `max_tokens` or
`max_completion_tokens`. If no output bound is present, the scheduler reserves
the provider's full available TPM capacity and refunds unused tokens from the
non-streaming response's `usage`. Set a realistic output limit for concurrent
batch throughput.

An upstream 429 cools that provider for its exact `Retry-After` value when
present, or exponential backoff beginning at one second otherwise. Three
consecutive 5xx, timeout, or malformed-body failures open its circuit for 60
seconds, followed by one half-open probe. The proxy can fail over to another
provider that maps the same alias.

If no mapped provider is eligible, the proxy immediately returns HTTP 429 and a
`Retry-After` based on the soonest refill. It never queues indefinitely and
never substitutes an unrelated model. A concrete model is sent only to a
provider whose configured model selector matches it.

## Terms of service — read before designing anything

**One honest key per provider.** This tool must never help anyone hold multiple
accounts at a single provider to multiply a free tier. OpenRouter, Groq and
Google AI Studio all explicitly prohibit that; it gets keys banned rather than
throttled, and a tool that encourages it is worse than useless.

What IS legitimate, and what this tool does:

- **many providers, one key each** — OpenRouter + Groq + Google AI Studio +
  NVIDIA + Mistral each set their own limits; stacking across them is
  entirely within the rules
- **several keys a user genuinely holds** (personal + employer, org keys) —
  configured explicitly by the user, never generated or suggested

Therefore:

- the config schema takes **one key per provider entry**, and each entry names a
  provider; two entries for the same provider are allowed (a user may hold two
  legitimate keys) but the README must state plainly that multi-accounting to
  dodge limits is a ToS violation and unsupported.
- **never exceed a published limit.** Back off on 429, honour `Retry-After`.
  Being a good citizen is also what keeps the keys working.
- no key-generation, no signup automation, no CAPTCHA handling. Ever.

## Development

To work on the code, link a checkout instead of installing the download:

```sh
git clone https://github.com/jhammant/free-llm-skill.git
cd free-llm-skill
npm link
```

Tests use fake providers only—no network and no real keys:

```sh
npm test
```

The package is MIT licensed.
