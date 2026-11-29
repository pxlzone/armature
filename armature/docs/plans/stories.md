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

This is the first kind of element that is not architecture. It is optional: a repo with no `armature/stories/` folder gets the same answers and the same check output as today.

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
- `backs` takes a node, `node#interface`, `node~link`, `node:requirement` or a flow. A shape or a change there is an error: neither is something a claim can stand on.
- `asks`, `claim` and `proof` are short prose. A beat with no `claim` (a heading, a form) is allowed and is never checked.
- `next` names the beat a reader is led to. Order is the order of the file; `next` is only for a beat that leads somewhere other than the following one.
- `change`, `modify` and `retire` work on a story and on a beat as they do on a flow.

### Names

A story is one more meaning a bare name can have. It joins the one resolution order of SPEC 5.1 after changes: node by full id, shape, flow, change, story, node by short name. `story:pricing` picks it, like `flow:` and `change:` today. A story named after a page will often share its name with a node; a document that writes such a name bare gets the existing `ambiguous-reference` warning, and the prefix settles it.

A beat is written `story/beat`, for example `pricing/refund`, and has no bare form.

`/` also separates folders, so the rule is by command, not by guessing:

- `show`, `impact`, `docs`, `rename`, a `covers:`, a change's `expects:` and a `[[reference]]` in a document take references. They never read their argument as a path, so `pricing/refund` there is the beat, whatever folders the repo has.
- `where`, `map` and `tests` take files. They do not learn about stories in this change, and keep reading `a/b` as a path.

### What is computed

Each beat that makes a claim gets a state, never typed. It is the worst of what its `backs` entries give, in the order unbacked, unchecked, backed.

| What `backs` names | backed | unbacked | unchecked |
|---|---|---|---|
| A node | built or verified | planned, building, stale, failing or retiring | |
| An interface or a link | built or verified, and seen in the code | planned, building, stale, failing or retiring; or declared and not seen in the code | built, where no detector reads that code |
| A requirement | verified by a current report, or confirmed by a person | failing | unverified: no report here, or no test names it |
| A flow | every link it walks is backed | any link it walks is unbacked, or the flow's own change is open | otherwise |

A beat with a claim and no `backs` at all is unchecked.

Retiring counts as unbacked on purpose: a page that leans on something a change is removing must hear about it while that change is open. Once the element is gone, the `backs` entry names nothing, which is an error.

Two warnings follow. Both are in the "model is incomplete" group, so the generated CI workflow, which fails a pull request on `--fail-on wrong`, lets them through:

- `unbacked-claim`: names the beat, the claim, and what does not stand and why (planned by which change, failing, being retired by which change).
- `bare-claim`: a claim with no `backs`. A team that means it accepts it in `system.yaml` with a reason, as with any other warning.

A claim that is unchecked because what it names could not be checked gets no warning of its own. The element already carries one (`untested-requirement`, `unread-node`), and the beat shows as unchecked, never as backed, in `armature stories` and `armature show`.

`unbacked-claim` is held back in one case only: the beat is tagged `change: X` or `modify: X`, X is still proposed or approved, and the entry that does not stand is planned or building under X itself. That says the page and the system land together. A stale, failing or retiring element is always reported, so is one that waits for a different change, and so is everything once X is done.

So a claim never fails a build. A broken story file does, as any broken model file does. These are errors:

- a `backs`, `goal` or `next` that names nothing, or a `backs` that names a shape or a change (`reference`);
- two beats of one story with the same id (`duplicate`);
- a `renders` that matches no file, unless an open change adds the beat (`reference`).

### Changes

A beat joins a change the way an interface does, so approval, `scope-changed` and `built-unapproved` need no new rule.

What a person approves about a beat is its claim and what backs it, so both are in the approved line:

```
add beat pricing/refund: "A refund from the admin page, the same day." backed by refunds
```

Rewording the claim or dropping an entry from `backs` after approval is therefore a scope change, as it is for an expectation below. `asks`, `proof` and `renders` are not part of the line: they may be polished while the page is built.

A change may also say what it expects of the beats it touches:

```yaml
# armature/changes/refunds-page.yaml
expects:
  - beat: pricing/refund
    text: Fewer readers leave the page at the refund question.
```

Each entry is an [[Expectation]] and one of the change's elements, text included. That is the whole of it in this change: the model records what was expected and by whom it was approved. What came of it is prose, in a `review` document tied to the change.

### Answers

- `armature show pricing` and `armature show pricing/refund` print a story and a beat.
- `armature impact <ref>` adds the beats that lean on the element. This is the half that serves whoever changes the system.
- `armature diff [git-ref]` lists stories and beats added and removed, a claim that was reworded, and an entry added to or dropped from `backs`. A reviewer reads a pull request from this answer, so a changed promise must be in it.
- `armature orient` lists stories under their own heading, and only when there are any.
- `armature stories` lists them with each beat's state. `armature stories --json` prints a manifest: every story, its beats in order, the files each renders, and the commit. A page's own build reads it to know which beat a file belongs to. Nothing else from the model is in it.
- `armature rename` rewrites a story or beat id wherever it is named, and rewrites `backs` when what it names is renamed.

### Where the code goes

[[core.stories]] is a new module, called from [[core.compiler]] the way the security and document checks already are. The compiler hands it the repo's file list, its resolver and the status it has computed for every element; the module returns stories, each beat's state, and problems. It reads nothing but the story files itself, which is why it declares one link.

The compiler keeps what only it can do: joining beats and expectations to changes, and putting `stories` on the graph. [[core.answers]], [[core.model-tools]] and [[cli]] each learn the new kind.

`src/story.ts` will import types from files [[core.compiler]] owns. The link between the two nodes covers that: an import between linked nodes counts as declared whatever the link is (SPEC section 11).

The story kind has to be added in the places that list kinds today: the validators and the schema, the reference index and its `kind:` prefixes, the join into changes, the reference types a document may name, rename, diff, and the text answers. That is deliberate. See "Options rejected" for why this change does not turn those lists into a plug-in point.

### What stays the same

- Every new key is optional, and every new check looks only at stories. No existing model file becomes invalid.
- The graph keeps `version: 1` and gains one key, `stories`, an empty list when there are none. Everything else in it, and every problem, is what it was. The viewer ignores the key for now.
- A change gains the optional `expects:`. An approval record keeps its fields; its element lines gain two forms, `beat` and `expect`.
- The planning gate is untouched. Story files carry no guard, so they are not guard files.
- `test/consistency.test.ts` will fail until the spec, the schema, the language skill and the compiler agree, which is the order of work: language first, then answers, then rename and diff.

The `Graph` shape in this repo's own model is read from `src/types.ts`, and this change does not tag it `modify: stories`, though the graph does gain a key. Tagging a shape read from code with one planned field makes `armature check` report `shape-fields` for every field the code has. That is a fault in the checker, noted as a todo on [[core.compiler]], and not something to work around here.

### Not in this change

- A stories lens in the viewer.
- Anything that measures a page. The model holds what a page means to say; a later change can decide whether the tool reads a report about how it did, the way it reads test reports today.
- Holding a beat's files still while something is being judged.
- `where`, `map` and `tests` for a beat.
- An MCP tool of its own. `show`, `impact` and `diff` already reach stories through [[agent.mcp]].

## Options rejected

**A beat as a node.** It would get files, rules, requirements and changes for free. But a node is "a thing that holds or moves data", and a section of a page is neither. Sixteen sections would crowd the architecture map, count against the budget of twelve, and need a node kind that means nothing to the security checks.

**A story as a flow.** A flow step must match a declared link. One section of a page does not call the next, so every story would need links invented for it.

**Tags.** They are flat labels with nothing checked against them. They can say that a node belongs to a page; they cannot hold a claim or name what backs it.

**A separate tool.** It would need its own references, changes, approvals and gate, and could not check a claim against the status of a flow, or show a beat in `impact`. Those two are the point.

**A core and packs first.** Making kinds pluggable means choosing the interface of a layer while only one layer exists. With stories built, there are two to compare. The cost is known and accepted: the lists of kinds grow by one, and a third kind added this way will hurt. That is the moment to split, not this one.

**`unbacked-claim` in the "model disagrees with the code" group.** It reads like a disagreement, and it would then fail every pull request that plans a page before its backing is built. A claim is a statement of intent; holding it against the system is information for a person, not a gate.

## Open questions

1. **The words.** `story` and `beat`, or `scenario` and `scene`? The plan uses the first pair because `flow` already holds the meaning of a scenario in this language.
2. **`story/beat`.** The rule under "Names" keeps `/` unambiguous by command. Is that acceptable, or should a beat get a separator no path uses?
3. **`bare-claim` by default.** Should a claim with no `backs` warn from the first day, or only when the story says `strict: true`? Warning by default follows "not checked is not the same as fine", and is noisy on the day a team writes its first story.
4. **`renders` as files or globs.** Files are exact and break on a move; globs survive a move and can match too much.
5. **The claim in the approved line.** It makes a reworded promise visible and needs a new approval for it. Is that the right weight, or should only `backs` be held?
6. **`expects` as prose.** It is one sentence per beat here. Giving it structure waits until there is something to hold it against.
7. **Concept count.** The spec says "nine concepts". Is a story the tenth with beats inside it, as a flow has steps, or are story and beat two?
