import ParseWorker from "./parse.worker.js?worker";

// Parses one file in a worker; resolves with [{ name, rows }] (one part per file / Excel sheet).
export function parseFile(file) {
  return new Promise((resolve, reject) => {
    const worker = new ParseWorker();
    worker.onmessage = (e) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data.parts);
      else reject(new Error(e.data.error));
    };
    worker.onerror = (err) => { worker.terminate(); reject(err); };
    worker.postMessage({ file });
  });
}
