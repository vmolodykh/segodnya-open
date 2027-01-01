import { Capacitor } from "@capacitor/core";

type SpeechResultLike = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type BrowserRecognition = {
  lang: string;
  onresult: ((event: SpeechResultLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => BrowserRecognition;
  webkitSpeechRecognition?: new () => BrowserRecognition;
};

export async function recognizeTaskTitle(): Promise<string> {
  if (Capacitor.getPlatform() === "android") {
    const { SpeechRecognition } = await import("@capacitor-community/speech-recognition");
    const { available } = await SpeechRecognition.available();
    if (!available) throw new Error("На устройстве нет службы распознавания речи");
    let { speechRecognition } = await SpeechRecognition.checkPermissions();
    if (speechRecognition !== "granted") {
      ({ speechRecognition } = await SpeechRecognition.requestPermissions());
    }
    if (speechRecognition !== "granted") throw new Error("Разреши доступ к микрофону в настройках приложения");
    const result = await SpeechRecognition.start({ language: "ru-RU", maxResults: 1, prompt: "Надиктуй задачу", popup: true });
    const transcript = result.matches?.[0]?.trim();
    if (!transcript) throw new Error("Не удалось распознать речь");
    return transcript;
  }

  const speechWindow = window as SpeechWindow;
  const Constructor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
  if (!Constructor) throw new Error("Голосовой ввод недоступен в этом браузере");
  return new Promise((resolve, reject) => {
    const recognition = new Constructor();
    let settled = false;
    recognition.lang = "ru-RU";
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript.trim();
      if (!transcript) return;
      settled = true;
      resolve(transcript);
    };
    recognition.onerror = () => { if (!settled) reject(new Error("Не удалось распознать речь")); };
    recognition.onend = () => { if (!settled) reject(new Error("Не удалось распознать речь")); };
    try { recognition.start(); } catch { reject(new Error("Не удалось запустить голосовой ввод")); }
  });
}
