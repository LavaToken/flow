import "@testing-library/jest-dom/vitest";
import { cleanup, configure, getConfig } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(cleanup);

// `findBy…` and `waitFor` see an element as soon as React puts it on the page, which can
// be just before its effects (key listeners, subscriptions) run. Give those a turn, so a
// test never acts on a window that isn't listening yet. (Real timer, even under fakes.)
const nextTurn = globalThis.setImmediate;
const config = getConfig();
const wrap = config.asyncWrapper.bind(config);
configure({
  asyncWrapper: <T>(wait: (...args: unknown[]) => Promise<T>) =>
    wrap(async () => {
      const result: T = await wait();
      for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => nextTurn(resolve));
      return result;
    }) as Promise<T>,
});
