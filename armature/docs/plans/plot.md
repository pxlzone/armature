---
kind: plan
change: plot
about: [core.plot, core.stories, core.compiler, viewer.app, viewer.server, Story, Beat, Plot, PlotWay]
---
# The plot: a site's whole story as a map of its own

## Goal

Stories put each page into the model as beats. Nothing shows them. `armature stories` prints a list, and the viewer has no place for a story at all. A list of beats per page is not a plot: it does not show what the site tells from the first beat to the goal, where a reader can go from each beat, which page hands over to which, and which beats stand on nothing.

The **plot** is the whole site's story at once, with every beat, drawn by Armature as a second map beside the architecture. Beats are what the plot is made of, as nodes are what the architecture is made of.

It stays optional: a repo with no stories has no Plot lens and gets the same answers as today.

## Approach

### Two words added to the language

A story is one page. A plot needs to know how pages hand over to each other, and where a reader comes in.

```yaml
# armature/stories/home.yaml
title: Home page
headline: A buyer learns what the shop sells, sees the plans, and goes to the price.
entry: true                       # a reader arrives here from outside: search, a link
goal: api#checkout
beats:
  - id: hero
    asks: What is this?
    claim: Everything a small shop needs to take payments.
  - id: plans
    asks: Is there a plan for me?
    claim: Three plans, each with its price.
    leads: [pricing, pricing/refund]   # where this beat sends a reader on another page
```

- `leads` on a beat names stories, or beats of other stories as `story/beat`. It is every way the beat offers to another page: a card that opens a plan, a link to the pricing page. It adds ways; the next beat in the file still follows. `next` keeps its meaning, a jump inside the same story.
- `entry: true` on a story says readers arrive there from outside. A story with no `entry` is reached only through some beat's `leads`.
- `goal` is unchanged: the interface the story leads to. In the plot it is where a story's line ends.

Neither word is part of what a person approves about a beat. Like `asks` and `renders`, they may be polished while a page is built; `armature diff` lists them.

### What is checked

| Finding | Group | When |
|---|---|---|
| A `leads` that names no story or beat, or the beat's own story | error | always |
| `unreached-story` | incomplete | no beat leads to the story and it is not an entry |
| `dead-end-story` | incomplete | the story has no goal, and its last beat leads nowhere |

These are the plot's own version of "where the story breaks". Like the claim warnings, they never fail a build.

### Where it lives

A new module, `core.plot` (`src/plot.ts`), builds the plot from the stories: the stories in the order a reader can reach them, and every way between beats, each of one kind (follows, next, leads, goal). It also finds the two breaks above. The compiler calls it after the stories are collected and puts the result in the graph, so the viewer, `armature stories` and the manifest all read one plot. The viewer only draws it.

### The Plot lens

One more lens in the viewer, shown only when the model has stories. It does not overlay the architecture map; it replaces the canvas with the plot, laid out by the same engine, with the same zoom, the same Expand all and the same panel on the right.

- **A story is a group**, like a group of nodes: its title, its headline under it, and a mark when it is an entry. Collapsed, it is one tile with the number of its beats and of its claims that do not stand. Stories are placed left to right in the order a reader can reach them, entries first.
- **A beat is a tile** inside its story, top to bottom in the order of the file. The tile holds the beat's number in the story, its id and its question. Its border and a small mark with a word say how its claim stands: backed, unbacked, unchecked, or no claim. A beat or a story that a change adds is dashed, as planned nodes are; one a change alters or retires carries the same marks as on the architecture map.
- **Lines are the ways through.** A plain line from each beat to the next. A `next` jump as a curved line inside the story. A `leads` as a line that leaves the story for another story or beat. From a story's last beat, a line to its goal, drawn as the goal's own tile from the architecture (the interface and its node), so the plot ends in the system.
- **Expand all** shows every beat of every story: the whole plot.
- **Picking a beat** opens, in the panel: the question, the claim, the proof, the state of the claim with each thing that backs it and that thing's status, where it leads and what leads to it, the changes that touch it with what each expects, the files that draw the beat, and its pictures. Picking a backing that is a node, or belongs to one, switches to the Structure lens with that node selected.
- **Picking a story** opens its headline, audience, how a reader gets there, its goal, its beats and its findings. Picking a goal lists the stories that end in it.
- **A change shows on the plot**: a beat or a story an open change adds is dashed, one it alters or retires has a heavier border, and the panel names the change and opens it in the Work lens. From the Work lens, a picked change lists the stories and beats it touches, and lights them on the plot.
- **A node shows its pages**: on the architecture map, a node's panel lists the beats whose claims lean on it, each opening in the plot.

### Pictures of a beat

A picture is not what the plot is, but a person approving a beat wants to see it. The model may name a folder:

```yaml
# armature/system.yaml
stories:
  pictures: armature/storyboard     # <story>/<beat>-<width>[-<n>].jpg|png|webp
```

When a beat is open and files for it exist there, the panel shows them, with a switch per width found. Armature does not take pictures and does not know how they were made; any tool may write that folder, and it need not be committed. With no folder, or no file for a beat, nothing is missing from the map. The server gives out one image at a time, only from that folder and only image types.

### The manifest

`armature stories --json` gains, per beat, where it leads, and per story, whether it is an entry, so whatever reads the manifest sees the same plot the viewer draws. Nothing else from the model goes into it.

### What stays out

How a page performs is not part of the model, as the rules for stories already say. The plot shows what a site means to tell and whether the system stands behind it, and no number about readers goes on it.

## Options rejected

- **An overlay on the architecture map.** Beats beside nodes, with lines to what backs them. Sixty beats on a map of eight nodes hides both, and a beat is not a part of the system. The link between the two maps is a click, not a line.
- **A strip of screenshots.** Pictures of a page's sections in order show how it looks, not what it tells, and say nothing of how pages hand over.
- **Deriving the ways between pages from the code.** Reading links out of components would guess which link belongs to which beat, and would call a footer link a turn of the plot. A page's author says where a beat leads.
- **`next` for other pages too.** `next` replaces the following beat; a link to another page adds a way and replaces nothing. One word for both would make every card on a page end its story.

## Decided while building

- **No layout engine.** Stories are columns, beats run down them, and columns fill rows so that the picture stays near the shape of a screen. The same model always draws the same picture, and it is tested without a browser.
- **A shared goal is drawn once**, and every story that ends there meets at it.
- **Stories in a loop** keep the place they were first reached in, breadth first from the entries.
- **The breaks are said only once a model uses `entry` or `leads`.** A model with stories written before the plot gets no new warning.
- **The static export has no pictures.** It has no server to ask; the map itself is whole.

- **The two maps point at each other.** A node's panel lists the beats that lean on it, and each opens in the plot. A change picked in the Work lens lists what it does to the plot, and "Show on the plot" lights those beats there with their stories open.
