# context-health

A Claude Code plugin that shows, and warns about, signs that Claude's answers may be degrading because of what is in the context or the project folder.

```
health 25/100 normal · ctx 72% · compact 1
```

- **health**: estimated risk. **Higher is worse**: `normal` below 40, `watch` from 40, `high risk` from 70.
- **ctx**: how full the auto-compact window is.
- **compact**: how many times this session was compacted.

The score is a heuristic, not a measurement of answer quality. The plugin only warns: it never blocks, edits or deletes anything.

## Install

Needs Node.js on PATH.

```
claude plugin marketplace add KaoLost277/claude-context-window
claude plugin install context-health@local-mods
```

## What it checks

| When | Signs |
|---|---|
| Session start | missing imports, dead paths, long or repeated instructions in `CLAUDE.md`/`AGENTS.md`; several versions of one file; large logs or data |
| Failed tool call, end of turn | context nearly full, repeated compaction, the same failure again, re-reading, undone edits, editing in circles |

Run `/context-health` for a deeper review by Claude. That command uses tokens; the status line and warnings do not.

All thresholds are in `lib/config.js`.

## Data

The status line and warnings run locally and send nothing. State in `~/.claude/plugins/data/` holds numbers, hashes, file names and program names, not full commands or conversation text.

## Develop

```
node --test test/all.test.js      # Node 22.18+
node scripts/replay.js <transcript.jsonl>...   # when would it have warned in past sessions?
claude plugin validate .
```

Set `CONTEXT_HEALTH_DEBUG=1` to see hook errors. The transcript format is not a stable API; if Claude Code changes it, update `lib/transcript.js`.
