import { mountAndroidDownload } from "./androidDownload";

const host = document.querySelector("#publicAndroidDownload");
if (host) {
  const view = mountAndroidDownload(host, { qr: true, label: "Скачать приложение для Android" });
  void view.refresh();
}
