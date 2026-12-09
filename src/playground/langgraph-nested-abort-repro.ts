
import {
    Annotation,
    StateGraph,
    START,
    END,
} from '@langchain/langgraph';

const State = Annotation.Root({
    value: Annotation<number>(),
});

const root = new AbortController();
const local = new AbortController();

let observed = false;

let release!: () => void;
const gate = new Promise<void>(resolve => {
    release = resolve;
});

let entered!: () => void;
const ready = new Promise<void>(resolve => {
    entered = resolve;
});

const child = new StateGraph(State)
    .addNode('work', async (_, config) => {
        console.log('[Child] Started');

        config.signal?.addEventListener('abort', () => {
            observed = true;
            console.log('[Child] Abort received');
        }, { once: true });

        entered();

        await gate;

        return { value: 1 };
    })
    .addEdge(START, 'work')
    .addEdge('work', END)
    .compile();

const parent = new StateGraph(State)
    .addNode('delegate', async () => {
        const pending = child.invoke(
            { value: 0 },
            { signal: local.signal }
        );

        const settled = pending.catch(() => undefined);

        await ready;

        local.abort(new Error('Local timeout'));

        console.log({
            localAborted: local.signal.aborted,
            rootAborted: root.signal.aborted,
            childObservedAbort: observed,
        });

        release();

        await settled;

        return { value: 2 };
    })
    .addEdge(START, 'delegate')
    .addEdge('delegate', END)
    .compile();

await parent.invoke(
    { value: 0 },
    { signal: root.signal }
);
