# dsh-lead-gen

> Turn a Douyin video link into a reviewable lead table: crawl the whole comment tree, classify it (A/B/C/D/E), grade the leads (S/A/B/C/X), and export an Excel sheet you can filter and review.

This is a **DSH plugin**. Rules (keyword tables, thresholds, regression goldens, reply templates) are **not** shipped in this repository — they live in your own profile file, so your business logic stays private while the code stays open.

## Install

```bash
git clone https://github.com/dnmsrc/dsh-lead-gen.git
cd dsh-lead-gen
node scripts/selfcheck.mjs      # structural check
```

Install as a DSH plugin (sandbox profile recommended):

```bash
dsh plugin --profile sb-lead-gen add file:/absolute/path/to/dsh-lead-gen
```

Install the crawl/classify skill into `~/.agents/skills/`:

```bash
node scripts/install-skill.mjs
```

## Features

| Tool | What it does |
|---|---|
| `lead_gen_status` | Show the active profile, category/grade systems, and regression golden counts |
| `lead_gen_classify` | Classify and grade a batch of comment texts locally (no network) |

The crawl pipeline (`skills/douyin-comments/`) does the heavier work: full comment tree, user profiles, Excel export with review dropdowns, batch mode, and two regression suites.

## Configuration

Rules are loaded from `skills/douyin-comments/profiles/`, in this order:

1. `DOUYIN_RULES_PROFILE` environment variable
2. `profiles/default.json` — **your private config** (git-ignored)
3. `profiles/example.json` — the generic example shipped with the repo

```bash
cp skills/douyin-comments/profiles/example.json skills/douyin-comments/profiles/default.json
# then edit categories / rules / rating / golden to match your business
```

After editing the word tables, re-run both regression suites — 100% agreement is the bar:

```bash
node skills/douyin-comments/bin/classify.mjs --csv "<master.csv>" --selftest
node skills/douyin-comments/bin/selftest-rating.mjs
```

## Usage

```bash
# one video, end to end
node skills/douyin-comments/bin/run.mjs --url "<share link>"

# a batch
node skills/douyin-comments/bin/batch.mjs --urls-file urls.txt
```

## Roadmap

- [x] Comment tree crawl + classification + grading + Excel export
- [ ] Search target videos from an idea
- [ ] Pick comments by rules and reply with configured templates
- [ ] Scheduled / real-time reply sync
- [ ] Settings UI: multi-platform accounts, rule editor, template editor

See [docs/路线图.md](docs/路线图.md) (Chinese).

## Privacy

This repository contains **no** crawled data and **no** login state. Output directories and browser profiles are git-ignored. Regression goldens are stored in your private profile, not in the repo.

## Related plugins

Part of the same author's local-tooling series:

- [interview-forge](https://github.com/dnmsrc/interview-forge) — offline practice client
- [resource-keeper](https://github.com/dnmsrc/resource-keeper) — local resource ledger
- [drone-dispatch-h5](https://github.com/dnmsrc/drone-dispatch-h5) — dispatch system front end

## License

[MIT](LICENSE)

## AI 生成声明

本项目的代码骨架、文档与重构由 AI 编程助手在人工审核下生成。规则词表与话术体系由项目所有者维护，不随仓库发布。
