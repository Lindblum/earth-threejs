// Layers → Cloud Time-Lapse: tile workers of its own (tileWorker.js), so its images, seconds of work each, don't hold up
// the map's tiles; made when first asked, and gone once there's nothing more to do.
export class FilmWorkers {
  /** `lanes`: how many jobs at once. */
  constructor(lanes) {
    this.lanes = lanes;
    this.workers = []; // { worker, busy (jobs) }
    this.jobs = new Map(); // id -> { resolve, reject }
    this.nextId = 1;
  }

  /** `message` done by whichever has the least to do: a promise of its answer. */
  ask(message) {
    if (this.workers.length < this.lanes && this.workers.every((w) => w.busy)) {
      const made = { worker: new Worker(new URL('./tileWorker.js', import.meta.url), { type: 'module' }), busy: 0 };
      made.worker.onmessage = ({ data }) => {
        const job = this.jobs.get(data.id);
        if (!job) return;
        this.jobs.delete(data.id);
        made.busy--;
        if (data.error) job.reject(new Error(data.error));
        else job.resolve(data);
      };
      this.workers.push(made);
    }
    const on = this.workers.reduce((a, b) => (b.busy < a.busy ? b : a));
    on.busy++;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.jobs.set(id, { resolve, reject });
      on.worker.postMessage({ ...message, id });
    });
  }

  /** The workers let go, with whatever they were at (AbortError). */
  stop() {
    for (const { worker } of this.workers) worker.terminate();
    this.workers = [];
    for (const { reject } of this.jobs.values()) reject(new DOMException('dropped', 'AbortError'));
    this.jobs.clear();
  }
}
