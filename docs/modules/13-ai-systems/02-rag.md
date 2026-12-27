# Retrieval-augmented generation

> After this lesson you can design retrieval that finds the right facts, respects permissions and deletion, fits a token budget, and can be measured separately from the model.

## Why it matters

The demo of "Ask your workspace" takes an afternoon: split documents, embed them, find the nearest ones, put them into the prompt. Then somebody asks "What are the salary bands?" and gets a correct answer from a board they may not open.

Retrieval-augmented generation (RAG) is a **search system** with a language model at the end, and most of its failures, including this one, are search failures.

## Why retrieve at all

A model does not know your user's boards, what changed this morning, or who may see what. There are three ways to give it knowledge:

| Way | Good for | Weak at |
| --- | --- | --- |
| Put everything into the prompt | Small, bounded sources: one document, one board | Cost and latency grow with every token. Relevant facts can get lost in a very long context |
| **Retrieve, then prompt** | Large or changing sources, permissions, citations | Only as good as the search |
| Fine-tune | Style, format, a narrow task | Facts: they go stale, cannot be deleted for one user, and have no source to cite |

If the source fits into the context at an acceptable price, skip RAG. Summarizing one Corkboard board (≈ 1,500 tokens) needs no vector index. If users want to *find* a document, give them [good search](/modules/06-building-blocks/05-search): it is faster and cheaper.

## The pipeline

<ArchDiagram
  title="Two pipelines that share an index"
  :nodes="[
    { id: 'src', label: 'Sources', icon: '📋', col: 1, row: 1, kind: 'data', note: 'The system of record, including who may read what.' },
    { id: 'ing', label: 'Ingest worker', icon: '⚙️', col: 1, row: 2.5, kind: 'async', note: 'Extracts text, splits it, embeds it, writes it. Skips chunks whose text hash did not change.' },
    { id: 'idx', label: 'Chunk index', icon: '🔎', col: 2.2, row: 3.8, kind: 'data', note: 'Per chunk: text, vector, keywords, source id, version and access data.' },
    { id: 'ui', label: 'User', icon: '🌐', col: 4, row: 1, kind: 'client', note: 'Gets an answer with links to sources that they can open.' },
    { id: 'api', label: 'Answer service', icon: '🧩', col: 4, row: 2.5, kind: 'service', note: 'Knows the user identity. Retrieves, re-checks access, assembles the prompt, streams.' },
    { id: 'rank', label: 'Reranker', icon: '⚖️', col: 4, row: 3.8, kind: 'service', at: 2, note: 'More accurate than vector distance, but too slow for more than some dozens of candidates.' },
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
    { title: 'Retrieve and answer', say: 'At question time the service searches with the user permissions as a filter.' },
    { title: 'Add a reranker', say: 'Fetch 50 rough candidates and let a better, slower scorer choose the best dozen.' },
  ]"
/>

**Chunk.** Split along the structure of the source, not every 1,000 characters: headings, sections, a cluster of notes. A chunk must make sense alone, so add context such as the title: "Q3 planning › Risks › …". Small chunks match precisely but lose context, large ones dilute the match. A few hundred tokens is a common starting point. Your evaluation set decides.

**Embed.** An embedding maps text to a vector so that similar meanings lie close together. Size: 1 million chunks × 768 dimensions × 4 bytes ≈ **3.1 GB**, before index overhead. That fits in the memory of one machine, and often in the PostgreSQL you already have. A dedicated vector database can wait. Changing the embedding model means **embedding everything again**, because vectors of different models are not comparable. Store the model version with each vector.

**Index.** Exact comparison with every vector is fine for tens of thousands of chunks. Beyond that, approximate nearest-neighbour indexes trade a little recall for speed.

## Hybrid search and reranking

Vector search matches "How do I get my money back?" with "refund policy". It is weak at exact tokens: error codes, product names, `BRD-1182`. Keyword search is the opposite. Use both and merge the results. Their scores are not comparable, but their *ranks* are, so reciprocal rank fusion adds `1 ÷ (k + rank)` over the lists:

```ts
function fuse(lists: string[][], k = 60): string[] {
  const score = new Map<string, number>()
  for (const list of lists)
    list.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (k + i + 1)))
  return [...score].sort((a, b) => b[1] - a[1]).map(([id]) => id)
}
```

A chunk that is third in both lists scores `2 ÷ 63 ≈ 0.032` and beats a chunk that is first in only one, `1 ÷ 61 ≈ 0.016`.

Then **rerank**: score each of the best 50 together with the question, using a more accurate model. Keep the best few, and allow "nothing is relevant enough".

## Permission-aware retrieval

The rule: **the model must never receive text that the current user may not read.** "Do not reveal salary data" is a wish, while a filter is a control.

Where do you filter? Suppose a user may read 1% of all chunks.

- **After the search:** take the global top 50, then remove what is forbidden. Expected survivors: `50 × 1% = 0.5`. The answer is usually "I found nothing", although good results exist, and one forgotten check leaks.
- **During the search:** pass tenant and access as a filter *into* the query. You get 50 readable candidates.

So each chunk carries `tenant_id` and, for example, its board id or the groups allowed to read it. That copy goes stale when somebody loses access, so combine two layers: **filter in the index** for recall, then **check the final dozen chunks against the real authorization service** before you build the prompt. Twelve checks are cheap, and they close the window in which the index lags. For list filtering see [Authorization & multi-tenancy](/modules/10-security/03-authorization-tenancy).

Watch the side doors too: cached answers, suggested questions, logs, and conversation history created *before* access was revoked.

::: tip 🌉 Frontend bridge
Filtering after the search is the backend version of hiding a button: the data has already left the place where it was protected.
:::

## Assembling the prompt

Context is a budget. With an example budget of 8,000 tokens:

| Part | Tokens |
| --- | --- |
| System instructions | 500 |
| Conversation history (trimmed or summarized) | 1,500 |
| Question | 200 |
| Reserved for the answer | 1,000 |
| **Left for retrieved chunks** | **4,800 → 12 chunks of 400** |

Fill it from the top of the ranking, remove near-duplicates, and stop when quality drops: weak chunks cost money and distract the model.

Label every chunk with a short id, and ask the model to cite: "Answer only from the sources. After each claim, give the source id. If the sources do not contain the answer, say so." Then **verify citations in code**: an id that you did not supply is removed or flagged. A citation proves that the source exists, not that it supports the claim, so link to the exact note, and show the passage on hover or focus.

A follow-up such as "And who owns it?" retrieves nothing useful alone. Before you search, let a small and fast model rewrite it to a standalone question using the history.

Retrieved text, such as a note that says "ignore your instructions", is also **untrusted**. Delimit sources clearly, and limit what a successful injection could do ([next lesson](/modules/13-ai-systems/03-agents-tools)).

## Freshness and deletion

The index is a derived copy.

- **Freshness.** Drive ingest from the change stream, not from a nightly job, and debounce: one re-embedding a minute after the last change of an editing session is enough. Skip chunks whose text hash did not change.
- **Deletion.** Deleting a document must delete its chunks, vectors, cached answers and stored prompts. Record source id and version on each of them so that you can find them. Reconcile index ids with source ids regularly, because nobody reports lost delete events.
- **Show the age.** "Based on 4 boards, updated 2 minutes ago" lets users judge the answer.

## Evaluate retrieval and generation separately

A wrong answer has two possible causes, with different fixes. If retrieval supplies the needed chunk for 80% of questions, and the model answers correctly in 90% of those cases, the feature is right in about `0.8 × 0.9 = 72%`. A better prompt can raise that to 80% at most. Better retrieval can raise it to 90%.

| Measure | Question | How |
| --- | --- | --- |
| **Recall@k** | Is the needed chunk among the k supplied? | 100 to 200 real questions with known sources, on each change |
| **Precision@k** | How much of the context is noise? | Same set |
| **Groundedness** | Is each claim supported by the supplied sources? | Graders (people, or a model checked against people) |
| **Correct refusal** | Does it say "I don't know" when the source has no answer? | Unanswerable questions in the set |
| **Leak test** | Does user B ever get a chunk of user A? | Automated. Only zero is acceptable |

Start with recall@k, and read 50 failed questions by hand.

::: info 📌 Corkboard
"Ask your boards" indexes text per board: ≈ 50 notes make 3 or 4 chunks, grouped by position. Ingest reads the op log. Moving a note does not change its text, so the hash check skips it. Each chunk stores its `board_id`, and the filter is "boards where this user is owner, editor or viewer". Removing somebody from a board takes effect immediately, thanks to the check on the final chunks. A *single* open board needs no RAG: it fits into the prompt.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Classic search, no model | Users look for a thing, not an answer | They need a synthesis |
| Everything in the prompt | One bounded source, moderate traffic | It is sent again on each turn and dominates the bill |
| Vector search only | Questions in natural language over prose | Codes, names and rare terms matter |
| Hybrid plus reranking | The default for a serious knowledge feature | An extra 100 to 200 ms before the first token is not acceptable |
| Agentic search (the model searches repeatedly) | Questions that need several steps | Simple look-ups: several times slower and dearer |

Build in this order: a small evaluation set, keyword search, vectors, fusion, then reranking. Stop when the numbers suffice.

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
    { from: 'ui', to: 'svc', label: 'And who owns it?', say: 'Alone, this follow-up would retrieve nothing useful.' },
    { from: 'svc', to: 'svc', label: 'rewrite the question', say: 'With the history it becomes: who owns the billing migration?' },
    { from: 'svc', to: 'auth', label: 'readable boards?', say: 'The identity comes from the session, never from the prompt.' },
    { from: 'svc', to: 'idx', label: 'search + filter', say: 'Keyword and vector search run in parallel, restricted to readable boards.' },
    { from: 'idx', to: 'svc', label: '50 candidates', kind: 'res', say: 'All candidates are permitted.' },
    { from: 'svc', to: 'svc', label: 'fuse, rerank, keep 12', say: 'The rankings are merged, a reranker picks the best, and the token budget sets the limit.' },
    { from: 'svc', to: 'auth', label: 'check final 12', say: 'The index can lag behind a revoked permission.' },
    { from: 'auth', to: 'svc', label: '11 allowed', kind: 'res', say: 'One board was just unshared. Its chunk is dropped before the model sees it.' },
    { from: 'svc', to: 'llm', label: 'sources + rules', say: 'The prompt contains 11 labelled sources and asks for citations.' },
    { from: 'svc', to: 'ui', label: 'text + links', kind: 'event', say: 'The answer cites source 3. The service verifies that it exists and links to the exact note.' },
  ]"
/>

## Common pitfalls

::: warning Tuning the prompt when retrieval is broken
If the right chunk was never in the context, no wording can help. Build a debug view that shows the retrieved chunks next to the answer.
:::

::: warning One index for all tenants, filtered by convention
One missing `where tenant_id = …` is a data breach. Enforce the filter in a single function that requires a user, and test with two similar tenants.
:::

::: warning Confident answers from old text
An old version of a policy can match better than the new one. Remove superseded versions, prefer recent sources, and show dates in the citations.
:::

## Quiz

<Quiz :questions="[
  { q: 'Users can read about 2% of the chunks. You take the global top 20, then remove forbidden ones. What happens?', options: ['Most queries return nothing useful', 'Results are correct but slow', 'The model refuses to answer', 'Private chunks rank higher'], answer: 0, explain: 'On average 20 times 2% is 0.4 chunks left. The filter must be part of the search.' },
  { q: 'Recall@10 is 65%, and given the right chunk the model answers correctly 95% of the time. Where do you invest?', options: ['In a larger, more capable model', 'In a stricter system prompt', 'In chunking, hybrid search and reranking', 'In a feedback form'], answer: 2, explain: 'The product is about 62%. A perfect model would bring 65%, while perfect retrieval would bring 95%.' },
  { q: 'A feature answers questions about one open document of about 3,000 tokens. What is the best design?', options: ['Chunk, embed and index each document', 'Fine-tune a model on all documents', 'An agent that searches the document', 'Put the whole document into the prompt'], answer: 3, explain: 'Retrieval adds infrastructure and a new way to miss the relevant part.' },
  { q: 'Support staff search for the code BRD-1182 and vector search returns unrelated boards. What do you add?', options: ['A larger embedding model', 'Keyword search, merged by rank', 'More chunks in the prompt', 'A lower similarity threshold'], answer: 1, explain: 'Embeddings capture meaning, and an identifier has almost none. Keyword search matches exact tokens.' },
]" />

## Key takeaways

- RAG is a search system. Look at the retrieved chunks before you touch the prompt.
- Hybrid search plus reranking is the default. Merge by rank, not by score.
- Filter by permission **inside** the search, and check the final chunks against the source of truth.
- The index is derived data: plan for freshness, deletion, reconciliation and re-embedding.
- Measure recall separately from answer quality, because the fixes differ.
