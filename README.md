# context-window

A Claude Code mod that shows how full the context window is, in a bar above the prompt.

```
Context ██████████░░░░░░░░░░ 50%  200k / 400k  (compact in 187k)
```

- Measures against your auto-compact window (`/autocompact`), not only the model's full window.
- Shows the tokens left before auto-compaction runs.
- Turns yellow at 60% and red at 85% of the way to compaction, with one toast at 85%.
- Shortens itself on narrow terminals.
- Makes no API calls and uses no tokens.

Run `/ctx` to hide or show the bar.

## Install

At the prompt of a terminal session:

```
/plugin install context-window --marketplace KaoLost277/claude-context-window
```

Answer `y` to add the marketplace, then choose a scope. From a shell:

```
claude plugin install context-window --marketplace KaoLost277/claude-context-window
```

## Also in this repository

[context-health](plugins/context-health/README.md) shows and warns about signs that answers may be degrading, such as repeated failures, compaction or confusing project files:

```
health 25/100 normal · ctx 72% · compact 1
```

```
/plugin install context-health --marketplace KaoLost277/claude-context-window
```

## Develop

```
claude plugin validate .
claude plugin test .
```
