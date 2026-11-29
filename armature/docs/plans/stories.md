---
kind: plan
change: stories
about: [core.stories, core.compiler, project.model, Story, Beat]
---
# Stories: the script of a page, as part of the model

## Goal

A project's pages say things about the system: what it does, for whom, how fast, what it never does. Those sentences live in page code and copy. The model does not know them, so two things go unseen:

- a page promises something that is still planned, or that a later change removed;
- someone changes a flow and has no way to learn that a page leans on it.

A **story** puts a page into the model as an ordered list of **beats**. A beat is one step of the page: the question a reader has at that point, the claim the page makes there, what proves it, and the model elements that back the claim. The check then holds each claim against the computed status of what backs it.

This is the first kind of element that is not architecture. It is optional: a repo with no `armature/stories/` folder gets the same graph, the same answers and the same check output as today.

## Approach

### The file

One file per story, in `armature/stories/`. The id is the file name, as for flows and changes.

```yaml
# armature/stories/pricing.yaml
title: Pricing page
headline: A buyer learns the price, then that a refund is one click.
audience: A buyer comparing plans
goal: api#checkout              # optional: the action the story leads to
beats:
  - id: price
    renders: web/app/pricing/plans.tsx
    asks: What does it cost me?
    claim: One price per seat, charged monthly.
    backs: [billing.worker#charge]
    next: refund
  - id: refund
    renders: web/app/pricing/refund.tsx
    asks: What if it does not fit?
    claim: A refund from the admin page, the same day.
    proof: The refund flow, shown as three steps.
    backs: [refunds]            # a flow that a change is still building
    change: refunds-page        # the beat itself is planned work
```

- `renders` names the files that draw the beat. They are ordinary source files and must be owned by a node, like any other file. A beat owns nothing.
- `backs` takes the references every other part of the language takes: a node, `node#interface`, `node~link`, `node:requirement`, a flow. They resolve through the one resolver in the compiler.
- `asks`, `claim` and `proof` are short prose. A beat with no `claim` (a heading, a form) is allowed and is never checked.
- `next` names the beat a reader is led to. Order is the order of the file; `next` is only for a beat that leads somewhere other than the following one.
- `change`, `modify` and `retire` work on a story and on a beat as they do on a flow.

A beat is written `story/beat`, for example `pricing/refund`, in changes, documents and commands. The `/` is free in references today.

### What is computed

Each beat that makes a claim gets a state, never typed:

| State | When |
|---|---|
| backed | Everything in `backs` is built or verified. A flow counts as built when every link it walks is built |
| ahead | Something in `backs` is planned, building, stale or failing |
| unchecked | The beat makes a claim and names nothing that backs it |

Two warnings follow, both off the list of errors so that a page never blocks a build:

- `claim-ahead` (model disagrees with the code): names the beat, the claim and what it waits for. It goes away when the backing element is built, or when the beat is tagged with the same change, which says the page and the system land together.
- `bare-claim` (model is incomplete): a claim with no `backs`. A team that means it accepts it in `system.yaml` with a reason, as with any other warning.

A `backs`, `goal` or `next` that names nothing is an error of the existing `reference` code. A `renders` that matches no file is an error unless an open change adds the beat.

### Changes

A beat joins a change the way an interface does, so approval, `scope-changed` and `built-unapproved` need no new rule. The line a person approves reads `add beat pricing/refund` or `modify beat pricing/price`.

A change may also say what it expects of the beats it touches:

```yaml
# armature/changes/refunds-page.yaml
expects:
  - beat: pricing/refund
    text: Fewer readers leave the page at the refund question.
```

Each entry is an [[Expectation]] and one of the change's elements, text included. Rewording it after approval is a scope change. That is the whole of it in this change: the model records what was expected and by whom it was approved. What came of it is prose, in a `review` document tied to the change.

### Answers

- `armature show pricing` and `armature show pricing/refund` print a story and a beat.
- `armature impact <ref>` adds the beats that lean on the element. This is the half that serves whoever changes the system.
- `armature orient` lists stories under their own heading, and only when there are any.
- `armature stories` lists them with each beat's state. `armature stories --json` prints a manifest: every story, its beats in order, the files each renders, and the commit. A page's own build reads it to know which beat a file belongs to. Nothing else from the model is in it.
- `armature rename` rewrites a story or beat id wherever it is named, and rewrites `backs` when what it names is renamed.

### Where the code goes

[[core.stories]] is a new module, called from [[core.compiler]] the way the security and document checks already are: it is handed the resolver and the computed statuses, and returns stories and problems. The compiler keeps the things only it can do: joining beats to changes, and putting `stories` on the graph. [[core.answers]], [[core.model-tools]] and [[cli]] each learn the new kind.

The story kind has to be added in the places that list kinds today: the validators and the schema, the reference index and its `kind:` prefixes, the join into changes, the reference types a document may name, rename, and the text answers. That is deliberate. See "Options rejected" for why this change does not turn those lists into a plug-in point.

### What stays the same

- Every new key is optional, and every new check looks only at stories. No existing model file becomes invalid.
- The graph keeps `version: 1` and gains `stories`, empty when there are none. The viewer ignores it for now.
- The planning gate is untouched. Story files carry no guard, so they are not guard files.
- `test/consistency.test.ts` will fail until the spec, the schema, the language skill and the compiler agree, which is the order of work: language first, then answers, then rename.

### Not in this change

- A stories lens in the viewer.
- Anything that measures a page. The model holds what a page means to say; a later change can decide whether the tool reads a report about how it did, the way it reads test reports today.
- Holding a beat's files still while something is being judged.
- An MCP tool of its own. `show` and `impact` already reach stories through [[agent.mcp]].

## Options rejected

**A beat as a node.** It would get files, rules, requirements and changes for free. But a node is "a thing that holds or moves data", and a section of a page is neither. Sixteen sections would crowd the architecture map, count against the budget of twelve, and need a node kind that means nothing to the security checks.

**A story as a flow.** A flow step must match a declared link. One section of a page does not call the next, so every story would need links invented for it.

**Tags.** They are flat labels with nothing checked against them. They can say that a node belongs to a page; they cannot hold a claim or name what backs it.

**A separate tool.** It would need its own references, changes, approvals and gate, and could not check a claim against the status of a flow, or show a beat in `impact`. Those two are the point.

**A core and packs first.** Making kinds pluggable means choosing the interface of a layer while only one layer exists. With stories built, there are two to compare. The cost is known and accepted: the lists of kinds grow by one, and a third kind added this way will hurt. That is the moment to split, not this one.

## Open questions

1. **The words.** `story` and `beat`, or `scenario` and `scene`? The plan uses the first pair because `flow` already holds the meaning of a scenario in this language.
2. **`story/beat`.** Any objection to `/` as the fourth separator, beside `#`, `~` and `:`?
3. **`bare-claim` by default.** Should a claim with no `backs` warn from the first day, or only when the story says `strict: true`? Warning by default follows "not checked is not the same as fine", and is noisy on the day a team writes its first story.
4. **`renders` as files or globs.** Files are exact and break on a move; globs survive a move and can match too much.
5. **`expects` as prose.** It is one sentence per beat here. Giving it structure waits until there is something to hold it against.
6. **Concept count.** The spec says "nine concepts". Is a story the tenth with beats inside it, as a flow has steps, or are story and beat two?
