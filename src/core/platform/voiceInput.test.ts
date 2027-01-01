import { afterEach, describe, expect, it } from "vitest";
import { recognizeTaskTitle } from "./voiceInput";

afterEach(() => {
  Reflect.deleteProperty(window, "SpeechRecognition");
  Reflect.deleteProperty(window, "webkitSpeechRecognition");
});

describe("voice task input", () => {
  it("returns a Russian browser transcript", async () => {
    class MockRecognition {
      lang = "";
      onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null = null;
      onerror: (() => void) | null = null;
      onend: (() => void) | null = null;
      start() { this.onresult?.({ results: [[{ transcript: "  Позвонить врачу  " }]] }); }
    }
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: MockRecognition });
    await expect(recognizeTaskTitle()).resolves.toBe("Позвонить врачу");
  });

  it("reports unsupported browser recognition clearly", async () => {
    await expect(recognizeTaskTitle()).rejects.toThrow("Голосовой ввод недоступен в этом браузере");
  });

  it("rejects recognizer errors", async () => {
    class MockRecognition {
      lang = "";
      onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null = null;
      onerror: (() => void) | null = null;
      onend: (() => void) | null = null;
      start() { this.onerror?.(); }
    }
    Object.defineProperty(window, "webkitSpeechRecognition", { configurable: true, value: MockRecognition });
    await expect(recognizeTaskTitle()).rejects.toThrow("Не удалось распознать речь");
  });
});
