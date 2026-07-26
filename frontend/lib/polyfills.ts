/**
 * ES2024 Promise.withResolvers polyfill
 * 用于兼容旧版 Android WebView (Chromium < 119)
 * pdfjs-dist v6+ 内部依赖此 API
 */
if (typeof Promise.withResolvers !== 'function') {
  // 给旧运行时补 ES2024 API
  Promise.withResolvers = function <T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}
