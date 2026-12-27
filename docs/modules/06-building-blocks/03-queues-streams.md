# Queues, logs & streams

> After this lesson you can decide whether work should wait in line, pick between a queue, a log and pub/sub, and design an
> interface that is honest about work that has not finished yet.

## Why it matters

"Export board as PDF" takes 12 seconds. Today the button starts a request, the request renders the PDF, and a proxy cuts it off at 30 seconds for
large boards. Users see an error, click again, and now the server renders it twice.

The usual fix is "put it in a queue". That solves the timeout and raises new questions: what does the button show now, what if the worker dies
halfway, and who notices when the line is 40 minutes long? A queue does not make work faster. It lets the work happen **later, at the pace of the worker**, and
"later" is a product decision.

## Three things called "a queue"

| | Work queue | Log (stream) | Pub/sub |
| --- | --- | --- | --- |
| Question it answers | Who does this job? | What happened, in order? | Who is listening right now? |
| After reading | Message is deleted | Message stays until retention ends | Message is gone |
| Consumers | Compete: each message to one worker | Each group reads everything at its own position | Every current subscriber |
| Replay | No | Yes, move the position back | No |
| Offline consumer | Finds the message later | Continues where it stopped | Misses it |
| Examples | SQS, RabbitMQ | Kafka, Kinesis, Redis Streams | Redis pub/sub |

The distinction that decides most designs is **command or fact**. "Render this PDF" is a command: one worker, once, then forget. "Note moved on board 42" is a fact:
search, notifications and analytics each want it, and next year's feature will want last month's. Commands go in queues and facts go in logs.

Pub/sub is a delivery mechanism with no memory. That is fine if the receiver can recover by other means, as an SSE client does when it
resumes by sequence number.

## Delivery: assume twice

- **At most once**: acknowledge, then work. A crash loses the job.
- **At least once**: work, then acknowledge. A crash in between repeats the job.
- **Exactly once** *delivery* over an unreliable network is not on offer. What you can build is an exactly-once **effect**: at-least-once delivery plus an
  [idempotent](/modules/08-distributed/04-idempotency-sagas) consumer.

So choose at least once and make repeats harmless. Write the PDF to a path derived from the job id, insert with a unique key, or send the payment provider an idempotency key.
Sending an email is the hard case: check a "sent" record first, and accept that a crash at the wrong moment can still send two.

A work queue hides a message from others while someone works on it. That is the **visibility timeout**. If the worker does not acknowledge in time, the message
reappears. Set it too short and healthy slow jobs run twice, in parallel. Too long, and a crash delays the job by that much. Take a value well above your
slowest normal job, or let workers extend it while they make progress.

**Retries** need backoff with jitter, a limit, and a place to give up. A **poison message** is one that fails every time, such as a board with a corrupt image. Without a limit it is
retried forever and uses up a worker. After about five attempts, move it to a **dead-letter queue**, alert someone, and keep the reason. A dead-letter queue nobody
reads is a slower way of losing data.

## Order costs parallelism

A single global order means a single consumer. Logs offer a compromise: split the topic into **partitions** by key. Order holds *within* a partition,
and different partitions run in parallel. Within a consumer group each partition goes to exactly one consumer, so **the number of partitions caps your
parallelism**: with 12 partitions, a 13th consumer sits idle.

Choose the key by asking what must be in order. For board events it is `board_id`: events of one board are ordered, and nobody cares about the order between two boards. Three costs come with it:

- A hot key makes a hot partition. More consumers do not help.
- One slow or failing message blocks everything behind it in that partition. You must decide: skip it, park it, or stop.
- Changing the partition count changes which partition a key maps to, which breaks ordering during the change. Choose generously at the start.

## Lag is the number to watch

A queue turns overload from errors into **delay**. Users stop seeing 503s and start asking where their export is. So alert on lag, and measure it in time: *how old is the
oldest unprocessed message?* 10,000 waiting thumbnails may be ten seconds of work, and 50 waiting videos may be an hour.

Capacity is Little's law again. At 30 jobs/s and 2 s per job you need at least 60 busy workers. At 60, utilization is 100% and the line never shrinks. At 80, the
spare capacity is 10 jobs/s, so a backlog of 6,000 jobs drains in 10 minutes. **Recovery time = backlog ÷ spare capacity**, and with no
spare capacity it is never.

A queue also does not remove **backpressure**. If producers are faster than consumers all day, the queue only chooses when you fall over. Decide what happens at the limit: reject new work
with a 429, drop the least valuable jobs, or merge duplicates (one re-index per board is enough, however many edits arrived).

::: tip 🌉 Frontend bridge
You have built these. An offline outbox in IndexedDB is a durable queue with at-least-once delivery, which is why each op needs an id. Debounce is merging jobs. Dropping `pointermove`
events to one per frame is load shedding. And an action history you can replay is a log.
:::

## What the user sees

Synchronous is still the best default. If the work takes under a second and the user needs the result, do it in the request.
Move it out when it is slow, bursty, retried against an unreliable third party, or irrelevant to the response.

Once it is asynchronous, the API must say so:

```http
POST /boards/42/exports
Idempotency-Key: 6f1c…

202 Accepted
Location: /exports/881
```

```ts
type ExportJob =
  | { status: 'queued'; position?: number }
  | { status: 'running'; progress: number } // 0 to 1, only if it is real
  | { status: 'done'; url: string; expiresAt: string }
  | { status: 'failed'; reason: string; retryable: boolean }
```

`202` means "accepted, not done". The job is a **resource with a URL**, so the UI can survive a reload, a second tab or tomorrow. Design it accordingly:

- The state lives on the server, not in the component that started it. List running exports somewhere the user can return to.
- Say what is true: "We're preparing your PDF. You can keep working." Do not show "Done" for a 202.
- Poll with growing intervals, or push the change if a stream is already open.
- Failed is a normal state with a next action, not a toast that disappears.

## You may already have a queue

A table and a few workers go a long way:

```sql
UPDATE jobs SET status = 'running', locked_until = now() + interval '5 minutes', attempts = attempts + 1
WHERE id = (
  SELECT id FROM jobs
  WHERE run_at <= now()
    AND (status = 'queued' OR (status = 'running' AND locked_until < now()))
  ORDER BY run_at
  LIMIT 1
  FOR UPDATE SKIP LOCKED
)
RETURNING *;
```

`SKIP LOCKED` lets workers claim different rows without waiting for each other, and `locked_until` is a visibility timeout. The large advantage: the job commits **in the same transaction** as the data it belongs to, so
there is never an order without its confirmation email job. Up to hundreds of jobs per second this is a sound choice. Move to a broker when the polling and
row churn compete with your main workload, or when several teams need the same events.

::: info 📌 Corkboard
Corkboard uses two of the three. The **`ops` table is a log**: append-only, ordered by `seq` within a board, replayed by clients that were away for up to 7 days. **Redis pub/sub** carries ≈ 4,600
deliveries/s at peak between gateways and may lose messages, because clients detect a gap in `seq` and fetch the missing ops. Thumbnails and exports go through a jobs table. There is no
Kafka: 1,160 ops/s and three consumers do not justify running it.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| In the request | Under about a second and the user waits for the result | It depends on a slow or flaky third party |
| Jobs table | Modest volume, job must commit with the data | Thousands of jobs per second |
| Work queue | Many independent jobs, elastic workers | Several systems need each message, or need replay |
| Log | Many consumers, ordering per key, replay | One consumer and no need for history |
| Pub/sub | Live fan-out where a miss is recoverable | Losing a message loses data |

## ▶ Walkthrough

<SequencePlayer
  title="An export, a crash and a retry"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'q', label: 'Queue', icon: '📬' },
    { id: 'w', label: 'Workers', icon: '⚙️' },
  ]"
  :steps="[
    { from: 'ui', to: 'api', label: 'POST /exports', say: 'The user asks for a PDF. The request carries an idempotency key, so a double click creates one job.' },
    { from: 'api', to: 'q', label: 'enqueue 881', say: 'The API records the job and puts it in line.' },
    { from: 'api', to: 'ui', label: '202, /exports/881', kind: 'res', say: 'Accepted, not done. The interface shows a job the user can leave and come back to.' },
    { from: 'q', to: 'w', label: 'deliver 881', kind: 'event', say: 'Worker one takes the job. The queue hides the message for five minutes.' },
    { label: 'worker 1 crashes', over: ['w'], kind: 'error', say: 'Halfway through, the worker runs out of memory. It never acknowledges.' },
    { from: 'ui', to: 'api', label: 'GET /exports/881', say: 'The browser asks for progress.' },
    { from: 'api', to: 'ui', label: 'running', kind: 'res', say: 'The honest answer is still running. The user is not shown an error, because the system will recover.' },
    { from: 'q', to: 'w', label: 'deliver 881 again', kind: 'event', say: 'The visibility timeout passes and the message reappears. Worker two takes it.' },
    { label: 'write /exports/881.pdf', over: ['w'], kind: 'note', say: 'It writes to a path derived from the job id. If worker one had finished the file, this would only overwrite it.' },
    { from: 'w', to: 'q', label: 'ack', kind: 'res', say: 'Only now is the message deleted. Work first, acknowledge second.' },
    { from: 'api', to: 'ui', label: 'done, url', kind: 'event', say: 'The next poll or push shows a download link.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="uvb00oaa3k8" title="Kafka in 100 Seconds" author="Fireship" />

## Common pitfalls

::: warning Adding a queue in front of a database that is too slow
The queue absorbs the peak and nothing else. If the *average* write rate exceeds what the database can do, lag grows every day. Fix the rate first.
:::

::: warning Saving the row, then publishing the message
A crash between the two leaves an order with no event, or an event with no order. Use a jobs table in the same transaction, or the
[outbox pattern](/modules/08-distributed/04-idempotency-sagas).
:::

::: warning One queue for everything
A customer imports 50,000 images, and password-reset emails wait behind them. Separate queues by urgency and by duration, and cap what one tenant can have in flight.
:::

## Quiz

<Quiz :questions="[
  { q: 'Search, notifications and analytics each need every note change, and analytics wants to reprocess last week. What fits?', options: ['A work queue with three workers', 'Pub/sub with three subscribers', 'A log with three consumer groups', 'Three HTTP calls from the API'], answer: 2, explain: 'Each group reads everything at its own pace and can move back. In a work queue the three would compete for messages, and pub/sub has no history.' },
  { q: 'Workers handle 100 jobs/s and 90 jobs/s arrive. After an outage 36,000 jobs are waiting. How long until the line is empty?', options: ['One hour', 'Six minutes', 'Forty minutes', 'It never empties'], answer: 0, explain: 'Spare capacity is 10 jobs/s, and 36,000 ÷ 10 = 3,600 seconds. Dividing by 100 ignores the jobs that keep arriving.' },
  { q: 'Jobs usually take 20 s, sometimes 90 s. The visibility timeout is 30 s. What will you observe?', options: ['Slow jobs are cancelled at 30 s', 'Slow jobs run on two workers at once', 'Slow jobs move to the dead-letter queue at once', 'Slow jobs lose their place in the order'], answer: 1, explain: 'The queue cannot tell slow from dead. The message reappears while the first worker is still busy. Raise the timeout or extend it while working, and keep the job idempotent.' },
  { q: 'A topic has 8 partitions keyed by board. Lag grows on one partition only. What helps?', options: ['Adding consumers to the group', 'Raising the retention period', 'Switching the topic to at-most-once', 'Finding the hot board or stuck message'], answer: 3, explain: 'One partition has one consumer, so extra consumers stay idle. Either one key is too hot, or one message keeps failing and blocks the rest.' },
]" />

## Key takeaways

- A queue moves work in time. It does not make it faster, and it hides overload as **delay**.
- **Commands** go in work queues, **facts** in logs, and pub/sub is for messages you can afford to miss.
- Choose at-least-once delivery and **idempotent** consumers. Give retries a limit and somebody to read the dead letters.
- Order holds per partition key, and the partition count limits parallelism.
- Alert on the **age of the oldest message**. Recovery time is backlog ÷ spare capacity.
- A `202` needs a job resource and a UI that tells the truth about "not yet".
