// @vitest-environment jsdom
import { beforeEach, afterEach, expect, test, vi } from "vitest";
const h=vi.hoisted(()=>({ read:vi.fn(), listen:vi.fn(), install:vi.fn(), remove:vi.fn() }));
vi.mock("@capacitor/app",()=>({App:{getInfo:async()=>({build:"138",version:"1.1.12"})}}));
vi.mock("@capacitor/core",()=>({Capacitor:{isNativePlatform:()=>true},registerPlugin:()=>({getReleaseManifest:h.read, addListener:h.listen, installUpdate:h.install})}));
import { setupReleaseUpdates } from "./releases";
const stable={versionName:"1.1.13",versionCode:139,packageName:"com.segodnya.app",androidApkUrl:"https://app.segodnya.example/downloads/segodnya-android-1.1.13.apk",androidApkSha256:"f".repeat(64),signerSha256:"a".repeat(64),androidApkSize:100,releaseNotes:"test",releasedAt:"2026-12-27T10:00:00.000Z"};
let listener:EventListenerOrEventListenerObject|undefined;
beforeEach(()=>{
 document.body.innerHTML='<div class="shell"><button id="headerVersion"></button><div id="androidUpdateSettings" hidden><button id="settingsVersionCheck">Проверить обновление</button></div></div>';
 vi.useFakeTimers();
 h.read.mockReset().mockResolvedValue(stable);
 h.install.mockReset().mockResolvedValue({permissionRequired:true});
 h.remove.mockReset().mockResolvedValue(undefined);
 h.listen.mockReset().mockResolvedValue({remove:h.remove});
 const orig=document.addEventListener.bind(document);
 vi.spyOn(document,"addEventListener").mockImplementation((type, cb, opt)=>{if(type==="visibilitychange") listener=cb; orig(type,cb,opt);});
});
afterEach(()=>{if(listener)document.removeEventListener("visibilitychange",listener); vi.restoreAllMocks(); vi.useRealTimers();});
const flush=async()=>{for(let i=0;i<12;i++) await Promise.resolve();};
async function start(){setupReleaseUpdates(()=>{}); document.querySelector<HTMLElement>("#headerVersion")!.click(); await flush(); return document.querySelector<HTMLButtonElement>(".release-banner button")!;}
test("does not disable future attempts if optional progress registration fails",async()=>{
 h.listen.mockRejectedValue(new Error("no progress"));
 const b=await start();
 await b.onclick!(new PointerEvent("click"));
 expect(h.install).toHaveBeenCalledWith(expect.objectContaining({expectedVersionCode:139}));
 expect(b.disabled).toBe(false);
 expect(b.parentElement?.textContent).toContain("нажмите «Обновить» ещё раз");
});
test("download binds one manifest snapshot and cleanup errors cannot disable retry",async()=>{
 h.listen.mockImplementation(async()=>{h.read.mockResolvedValue({...stable,versionCode:140,versionName:"1.1.14"}); document.querySelector<HTMLElement>("#headerVersion")!.click(); await flush(); return {remove:h.remove};});
 h.remove.mockRejectedValue(new Error("listener gone"));
 h.install.mockResolvedValue({permissionRequired:false});
 const b=await start();
 await b.onclick!(new PointerEvent("click"));
 expect(h.install).toHaveBeenCalledWith(expect.objectContaining({expectedVersionCode:139, expectedVersionName:"1.1.13"}));
 expect(b.disabled).toBe(false);
 expect(b.parentElement?.textContent).toContain("Подтвердите обновление");
});

test("native Settings button is available and a later up-to-date manifest clears the stale offer",async()=>{
 const show=vi.fn();
 setupReleaseUpdates(show);
 const settings=document.querySelector<HTMLDivElement>("#androidUpdateSettings")!;
 expect(settings.hidden).toBe(false);
 settings.querySelector("button")!.click();
 await flush();
 const banner=document.querySelector<HTMLElement>(".release-banner")!;
 expect(banner.hidden).toBe(false);
 expect(banner.querySelector('[role="status"]')?.textContent).toContain("1.1.13");
 h.read.mockResolvedValue({...stable,versionCode:138,versionName:"1.1.12",androidApkUrl:stable.androidApkUrl.replace("1.1.13","1.1.12")});
 document.querySelector<HTMLButtonElement>("#headerVersion")!.click();
 await flush();
 expect(banner.hidden).toBe(true);
 expect(show).toHaveBeenCalledWith("Установлена последняя версия 1.1.12");
});
test("manual requests are coalesced while the native manifest check is pending",async()=>{
 let resolve!: (v: unknown) => void;
 h.read.mockReturnValue(new Promise(r=>{resolve=r;}));
 const show=vi.fn();
 setupReleaseUpdates(show);
 const settings=document.querySelector<HTMLButtonElement>("#settingsVersionCheck")!;
 settings.click();
 await flush();
 document.querySelector<HTMLButtonElement>("#headerVersion")!.click();
 expect(h.read).toHaveBeenCalledTimes(1);
 expect(show).toHaveBeenCalledWith("Уже проверяем обновления");
 resolve(stable);
 await flush();
 expect(document.querySelector(".release-banner")?.textContent).toContain("1.1.13");
});
test("a stalled optional progress subscription never delays the install request",async()=>{
 let finish!: (v: {remove:()=>Promise<void>}) => void;
 h.listen.mockReturnValue(new Promise(r=>{finish=r;}));
 const b=await start();
 const attempt=b.onclick!(new PointerEvent("click"));
 await flush();
 const started=h.install.mock.calls.length;
 finish({remove:h.remove});
 await attempt;
 await flush();
 expect(started).toBe(1);
 expect(h.remove).toHaveBeenCalledTimes(1);
 expect(b.disabled).toBe(false);
});
test("returning from installer without an install keeps the update offered",async()=>{
 h.install.mockResolvedValue({permissionRequired:false});
 const b=await start();
 await b.onclick!(new PointerEvent("click"));
 expect(b.parentElement?.textContent).toContain("Подтвердите обновление");
 vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
 document.dispatchEvent(new Event("visibilitychange"));
 await flush();
 expect(b.parentElement?.textContent).toContain("Доступна версия 1.1.13");
 expect(b.disabled).toBe(false);
});
