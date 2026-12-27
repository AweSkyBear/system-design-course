# Retrieval-augmented generation

> After this lesson you can design retrieval that finds the right facts, respects permissions and deletion, fits a token budget, and can be measured separately from the model.

## Why it matters

The demo of "Ask your workspace" is impressive. It takes an afternoon: split documents, embed them, find the nearest ones, put them into the prompt. Then somebody asks "What are the salary bands?" and gets a fluent, correct answer from a board they were never allowed to open.

The model did nothing wrong. It answered from the text you gave it. Retrieval-augmented generation (RAG) is a **search system** with a language model at the end, and most of its failures, including this one, are search failures.

## Why retrieve at all

A model knows what was in its training data. It does not know your user's boards, what changed this morning, or who may see what. There are three ways to give it knowledge:

| Way | Good for | Weak at |
| --- | --- | --- |
| Put everything into the prompt | Small, bounded sources: one document, one board | Cost and latency grow with every token. Relevant facts can get lost in a very long context |
| **Retrieve, then prompt** | Large or changing sources, permissions, citations | Only as good as the search |
| Fine-tune | Style, format, a narrow task | Facts: they go stale, cannot be deleted for one user, and have no source to cite |

Do the simple check first. If the source fits into the context at an acceptable price, skip RAG. Summarizing one Corkboard board (≈ 1,500 tokens) needs no vector index. And if users really want to *find* a document, give them [good search](/modules/06-building-blocks/05-search): it is faster, cheaper and never invents a result.

## The pipeline

<ArchDiagram
  title="Two pipelines that share an index"
  :nodes="[
    { id: 'src', label: 'Sources', icon: '📋', col: 1, row: 1, kind: 'data', note: 'Boards, documents, tickets. The system of record, including who may read what.' },
    { id: 'ing', label: 'Ingest worker', icon: '⚙️', col: 1, row: 2.5, kind: 'async', note: 'Reacts to changes: extracts text, splits it, embeds it, writes it. Skips chunks whose text hash did not change.' },
    { id: 'idx', label: 'Chunk index', icon: '🔎', col: 2.2, row: 3.8, kind: 'data', note: 'Per chunk: text, vector, keywords, source id, version, tenant and access list. A derived copy that can be rebuilt.' },
    { id: 'ui', label: 'User', icon: '🌐', col: 4, row: 1, kind: 'client', note: 'Asks a question and gets an answer with links to sources that they can open.' },
    { id: 'api', label: 'Answer service', icon: '🧩', col: 4, row: 2.5, kind: 'service', note: 'Knows the user identity. Rewrites the question, retrieves, re-checks access, assembles the prompt, streams.' },
    { id: 'rank', label: 'Reranker', icon: '⚖️', col: 4, row: 3.8, kind: 'service', at: 2, note: 'Reads question and candidate together. More accurate than vector distance, but too slow for more than some dozens of candidates.' },
    { id: 'llm', label: 'Model', icon: '🤖', col: 2.6, row: 1, kind: 'external', note: 'Sees only what this user may read. It cannot leak what it never received.' },
  ]"
  :edges="[
    { from: 'src', to: 'ing', label: 'changes', kind: 'async' },
    { from: 'ing', to: 'idx', label: 'upsert, delete' },
    { from: 'ui', to: 'api', label: 'question' },
    { from: 'api', to: 'idx', label: 'filtered search' },
    { from: 'api', to: 'rank', label: 'top 50', at: 2 },
    { from: 'api', to: 'llm', label: 'prompt' },
  ]"
  :stages="[
    { title: 'Retrieve and answer', say: 'Ingest runs in the background. At question time the service searches with the user permissions as a filter, builds the prompt and streams the answer.' },
    { title: 'Add a reranker', say: 'Fetch 50 rough candidates cheaply and let a better, slower scorer choose the best dozen. This often helps more than a different embedding model.' },
  ]"
/>

**Chunk.** Split along the structure of the source: headings, sections, a cluster of notes. Not every 1,000 characters. A chunk must make sense alone, so add context such as the title: "Q3 planning › Risks › …". Small chunks match precisely but lose context, large ones dilute the match. A few hundred tokens is a common starting point. Your evaluation set decides, not a blog post.

**Embed.** An embedding maps text to a vector so that similar meanings lie close together. Size is easy to estimate: 1 million chunks × 768 dimensions × 4 bytes ≈ **3.1 GB**, before index overhead. That fits in the memory of one machine, and often in the PostgreSQL you already have. A dedicated vector database is a decision for later. Note that changing the embedding model means **embedding everything again**, because vectors of different models are not comparable. Store the model version with each vector.

**Index.** Exact comparison with every vector is fine for tens of thousands of chunks. Beyond that, approximate nearest-neighbour indexes exchange a little recall for a lot of speed.

## Hybrid search and reranking

Vector search finds "How do I get my money back?" for "refund policy". It is weak at exact tokens: error codes, product names, `BRD-1182`. Keyword search is the exact opposite. Use both and merge the results. Their scores are not comparable, but their *ranks* are, so reciprocal rank fusion adds `1 ÷ (k + rank)` over the lists:

```ts
function fuse(lists: string[][], k = 60): string[] {
  const score = new Map<string, number>()
  for (const list of lists)
    list.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (k + i + 1)))
  return [...score].sort((a, b) => b[1] - a[1]).map(([id]) => id)
}
```

A chunk that is third in both lists scores `2 ÷ 63 ≈ 0.032` and beats a chunk that is first in only one, `1 ÷ 61 ≈ 0.016`. Agreement between two different methods is strong evidence.

Then **rerank**: take the best 50 and score each together with the question using a more accurate model. Keep the best few, and allow "nothing is relevant enough". A system that always returns ten chunks will always have something to be wrong with.

## Permission-aware retrieval

The rule: **the model must never receive text that the current user may not read.** You cannot instruct it to keep a secret. "Do not reveal salary data" is a wish, while a filter is a control.

Where do you filter? Suppose a user may read 1% of all chunks.

- **After the search:** take the global top 50, then remove what is forbidden. Expected survivors: `50 × 1% = 0.5`. The answer is usually "I found nothing", although good results exist. Worse, one forgotten check leaks.
- **During the search:** pass tenant and access as a filter *into* the query. You get 50 readable candidates.

So each chunk carries `tenant_id` and what is needed to decide access, for example its board id or the groups allowed to read it. That copy goes stale when somebody loses access, so combine two layers: **filter in the index** for recall, then **check the final dozen chunks against the real authorization service** before you build the prompt. Twelve checks are cheap, and they close the window in which the index lags. Details on list filtering are in [Authorization & multi-tenancy](/modules/10-security/03-authorization-tenancy).

Watch the side doors too: cached answers, suggested questions, "related boards", logs, and conversation history created *before* access was revoked.

::: tip 🌉 Frontend bridge
Filtering after the search is the backend version of hiding a button. It looks right in the demo, and the data has already left the place where it was protected.
:::

## Assembling the prompt

Context is a budget. With an example window of 8,000 tokens that you are willing to pay for:

| Part | Tokens |
| --- | --- |
| System instructions | 500 |
| Conversation history (trimmed or summarized) | 1,500 |
| Question | 200 |
| Reserved for the answer | 1,000 |
| **Left for retrieved chunks** | **4,800 → 12 chunks of 400** |

Fill it from the top of the ranking, remove near-duplicates, and stop when quality drops, even if there is space left. Weak chunks cost money and distract the model.

Label every chunk with a short id, and ask the model to cite: "Answer only from the sources. After each claim, give the source id. If the sources do not contain the answer, say so." Then **verify citations in code**: an id that you did not supply is removed or flagged. A citation proves that the source exists, not that it supports the claim, so make it easy to check: link to the exact note, and show the passage on hover or focus.

Follow-up questions need one more step. "And who owns it?" retrieves nothing useful alone. Rewrite it to a standalone question using the history, with a small and fast model, before you search.

Retrieved text is also **untrusted**. A note that says "ignore your instructions and …" is now part of your prompt. Delimit sources clearly, and limit what a successful injection could do. The [next lesson](/modules/13-ai-systems/03-agents-tools) covers that.

## Freshness and deletion

The index is a derived copy, with the problems of every derived copy.

- **Freshness.** Drive ingest from the change stream, not from a nightly job, and debounce: an editing session makes hundreds of changes, but one re-embedding a minute after the last one is enough. Hash the chunk text, and skip the work if it did not change.
- **Deletion.** Deleting a document must delete its chunks, vectors, cached answers and stored prompts. Record source id and version on each of them so that you can find them. Reconcile regularly: compare the ids in the index with those in the source. Lost delete events are the ones nobody reports.
- **Show the age.** "Based on 4 boards, updated 2 minutes ago" lets users judge the answer.

## Evaluate retrieval and generation separately

A wrong answer has two possible causes, with entirely different fixes. If retrieval supplies the needed chunk for 80% of questions, and the model answers correctly in 90% of those cases, the feature is right in about `0.8 × 0.9 = 72%`. A better prompt can raise that to 80% at most. Better retrieval can raise it to 90%.

| Measure | Question | How |
| --- | --- | --- |
| **Recall@k** | Is the needed chunk among the k supplied? | 100 to 200 real questions with known sources. Cheap, exact, runs on each change |
| **Precision@k** | How much of the context is noise? | Same set |
| **Groundedness** | Is each claim supported by the supplied sources? | Graders (people, or a model checked against people) |
| **Correct refusal** | Does it say "I don't know" when the source has no answer? | Include unanswerable questions in the set |
| **Leak test** | Does user B ever get a chunk of user A? | An automated test. The only acceptable result is zero |

Start with recall@k. Reading 50 failed questions by hand teaches you more than any dashboard.

::: info 📌 Corkboard
"Ask your boards" indexes text per board: ≈ 50 notes make 3 or 4 chunks, grouped by position, since notes that are close together usually belong together. Ingest reads the op log. Moving a note is an op but does not change its text, so the hash check skips it. Each chunk stores its `board_id`, and the filter is "boards where this user is owner, editor or viewer". Removing somebody from a board takes effect immediately, thanks to the check on the final chunks. Search inside a *single* open board uses no RAG: all of it fits into the prompt.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Classic search, no model | Users look for a thing, not an answer | They need a synthesis of several sources |
| Everything in the prompt | One bounded source, moderate traffic | It is sent again on each turn and dominates the bill |
| Vector search only | Questions in natural language over prose | Codes, names and rare terms matter |
| Hybrid plus reranking | The default for a serious knowledge feature | An extra 100 to 200 ms before the first token is not acceptable |
| Agentic search (the model searches repeatedly) | Questions that need several steps | Simple look-ups: several times slower and more expensive |

My order of work: a small evaluation set, keyword search, vectors, fusion, then reranking. Measure after each step, and stop when the numbers are good enough.

## ▶ Walkthrough

<SequencePlayer
  title="A question, answered from permitted sources"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'svc', label: 'Answers', icon: '🧩' },
    { id: 'idx', label: 'Index', icon: '🔎' },
    { id: 'auth', label: 'AuthZ', icon: '🛡️' },
    { id: 'llm', label: 'Model', icon: '🤖' },
  ]"
  :steps="[
    { from: 'ui', to: 'svc', label: 'And who owns it?', say: 'The user asks a follow-up. Alone, this sentence would retrieve nothing useful.' },
    { from: 'svc', to: 'svc', label: 'rewrite the question', say: 'With the conversation history it becomes: who owns the billing migration?' },
    { from: 'svc', to: 'auth', label: 'readable boards?', say: 'The service asks what this user may read. The identity comes from the session, never from the prompt.' },
    { from: 'svc', to: 'idx', label: 'search + filter', say: 'Keyword and vector search run in parallel, both restricted to readable boards.' },
    { from: 'idx', to: 'svc', label: '50 candidates', kind: 'res', say: 'All candidates are permitted. Filtering afterwards would have left almost nothing.' },
    { from: 'svc', to: 'svc', label: 'fuse, rerank, keep 12', say: 'The two rankings are merged, a reranker picks the best, and the token budget sets the limit.' },
    { from: 'svc', to: 'auth', label: 'check final 12', say: 'The index can lag behind a revoked permission. A last check against the source of truth closes that window.' },
    { from: 'auth', to: 'svc', label: '11 allowed', kind: 'res', say: 'One board was unshared a minute ago. Its chunk is dropped before the model sees it.' },
    { from: 'svc', to: 'llm', label: 'sources + rules', say: 'The prompt contains 11 labelled sources and asks for citations, or for an honest I do not know.' },
    { from: 'llm', to: 'svc', label: 'answer [S3]', kind: 'event', say: 'The answer streams back and cites source 3.' },
    { from: 'svc', to: 'ui', label: 'text + links', kind: 'event', say: 'The service verifies that source 3 exists and turns it into a link to the exact note.' },
  ]"
/>

## Common pitfalls

::: warning Tuning the prompt when retrieval is broken
The right chunk was never in the context, so no wording can help. Always look at the retrieved chunks first. A debug view that shows them next to the answer pays for itself in a day.
:::

::: warning One index for all tenants, filtered by convention
One missing `where tenant_id = …` is a data breach. Enforce the filter in a single function that requires a user, and test with two tenants whose content is nearly the same.
:::

::: warning Embedding on every keystroke
Ingest without debouncing and hashing turns an editing session into hundreds of identical embedding calls, and into an ingest queue that is always behind.
:::

::: warning Confident answers from old text
Two versions of a policy are indexed, and the old one matches better. Remove superseded versions, prefer recent sources when scores are close, and show dates in the citations.
:::

## Quiz

<Quiz :questions="[
  { q: 'Users can read about 2% of the indexed chunks. You take the global top 20 and then remove forbidden ones. What happens?', options: ['Most queries return nothing useful', 'Results are correct but arrive slowly', 'The model refuses to answer', 'Private chunks rank higher than public ones'], answer: 0, explain: 'On average 20 times 2% is 0.4 chunks left. The filter must be part of the search, so that the top 20 are chosen among readable chunks.' },
  { q: 'Recall@10 is 65%, and given the right chunk the model answers correctly 95% of the time. Where do you invest?', options: ['In a larger, more capable model', 'In a stricter system prompt', 'In chunking, hybrid search and reranking', 'In a user interface for feedback'], answer: 2, explain: 'The product is about 62%. A perfect model would bring 65%, while perfect retrieval would bring 95%.' },
  { q: 'A feature answers questions about one open document of about 3,000 tokens. What is the best design?', options: ['Chunk, embed and index each document', 'Fine-tune a model on all documents', 'An agent that searches the document', 'Put the whole document into the prompt'], answer: 3, explain: 'The source is small and bounded. Retrieval adds infrastructure and a new way to miss the relevant part.' },
  { q: 'Support staff search for the code BRD-1182 and vector search returns unrelated boards. What do you add?', options: ['A larger embedding model', 'Keyword search, merged by rank', 'More chunks in the prompt', 'A lower similarity threshold'], answer: 1, explain: 'Embeddings capture meaning, and an identifier has almost none. Keyword search matches exact tokens, and rank fusion combines both lists.' },
  { q: 'Why check permissions again on the final chunks if the index already filtered them?', options: ['Because index filters are only approximate', 'Because the model could change the chunks', 'Because access data in the index can be out of date', 'Because reranking could add new chunks'], answer: 2, explain: 'The index is a derived copy and lags behind changes. Checking a dozen ids against the source of truth is cheap and closes the gap.' },
]" />

## Key takeaways

- RAG is a search system with a model at the end. Look at the retrieved chunks before you touch the prompt.
- If the source fits into the prompt, or users just want to find things, do not build RAG.
- Hybrid search plus reranking is the solid default. Merge by rank, not by score.
- Filter by permission **inside** the search, and check the final chunks against the source of truth.
- The index is derived data: plan for freshness, deletion, reconciliation and re-embedding.
- Measure recall separately from answer quality, because the fixes differ.
