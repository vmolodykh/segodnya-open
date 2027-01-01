import { expect, test, type Page } from "@playwright/test";

async function signInWithEmulatedGoogle(page: Page, email: string) {
  await page.waitForFunction(() => typeof (window as Window & { __segodnyaAuthTestSignIn?: unknown }).__segodnyaAuthTestSignIn === "function");
  await page.evaluate(async (userEmail) => {
    const testWindow = window as Window & {
      __segodnyaAuthTestSignIn?: (address: string) => Promise<void>;
    };
    if (!testWindow.__segodnyaAuthTestSignIn) throw new Error("E2E Auth Emulator bridge is missing");
    await testWindow.__segodnyaAuthTestSignIn(userEmail);
  }, email);
}

async function createAllTask(page: Page, title: string) {
  await page.locator(".rail [data-view=\"all\"]").click();
  await page.locator("#allQuick").fill(title);
  await page.locator("#allQuick").press("Enter");
  await expect(page.locator(".task-title", { hasText: title })).toBeVisible();
}

async function waitUntilSynced(page: Page) {
  await expect(page.locator("#cloudBtn")).toHaveAttribute("data-sync-kind", "online", { timeout: 20_000 });
  await expect(page.locator("#cloudBtn")).toHaveAttribute("aria-label", /Синхронизировано/);
}

test("Google Auth Emulator links protected local data and Sync v2 exchanges tasks between clients", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const email = `cross-device-${Date.now()}@example.test`;
  const localTitle = `Локальная задача ${Date.now()}`;
  const phoneTitle = `Задача с телефона ${Date.now()}`;
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");
  await createAllTask(page, localTitle);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.evaluate(() => {
    const testWindow = window as Window & { __segodnya?: { prepareGoogleAccount?: () => boolean } };
    if (!testWindow.__segodnya?.prepareGoogleAccount?.()) throw new Error("Local account safety confirmation failed");
  });
  await signInWithEmulatedGoogle(page, email);
  await waitUntilSynced(page);
  await expect(page.locator(".task-title", { hasText: localTitle })).toBeVisible();
  const localBackup = await page.evaluate(() => localStorage.getItem("segodnya_local_backups_v2"));
  expect(localBackup).toContain(localTitle);

  const secondContext = await browser.newContext({ serviceWorkers: "block" });
  try {
    const phone = await secondContext.newPage();
    phone.on("pageerror", (error) => pageErrors.push(error.message));
    await phone.goto("/");
    await signInWithEmulatedGoogle(phone, email);
    await waitUntilSynced(phone);
    await phone.locator(".rail [data-view=\"all\"]").click();
    await expect(phone.locator(".task-title", { hasText: localTitle })).toBeVisible();

    await createAllTask(phone, phoneTitle);
    await expect(page.locator(".task-title", { hasText: phoneTitle })).toBeVisible({ timeout: 20_000 });

    await secondContext.setOffline(true);
    const offlineTitle = `Очередь после офлайна ${Date.now()}`;
    await createAllTask(phone, offlineTitle);
    await expect(phone.locator("#cloudText")).toContainText("Офлайн");
    await secondContext.setOffline(false);
    await expect(page.locator(".task-title", { hasText: offlineTitle })).toBeVisible({ timeout: 20_000 });

    await page.reload();
    await page.locator(".rail [data-view=\"all\"]").click();
    await expect(page.locator(".task-title", { hasText: phoneTitle })).toBeVisible();
    await waitUntilSynced(page);
    await page.locator("#cloudBtn").click();
    await expect(page.locator("#accountEmail")).toContainText(email);
    await expect(page.locator("#lastSyncText")).toContainText("Последняя успешная синхронизация:");
  } finally {
    await secondContext.close();
  }

  expect(pageErrors).toEqual([]);
});

test("two idle Sync v2 clients keep a stable status and do not write for ten minutes", async ({ browser }) => {
  test.setTimeout(11 * 60_000);
  const email = `idle-sync-${Date.now()}@example.test`;
  const contextA = await browser.newContext({ serviceWorkers: "block" });
  const contextB = await browser.newContext({ serviceWorkers: "block" });
  try {
    const [a, b] = await Promise.all([contextA.newPage(), contextB.newPage()]);
    await Promise.all([a.goto("/"), b.goto("/")]);
    await Promise.all([signInWithEmulatedGoogle(a, email), signInWithEmulatedGoogle(b, email)]);
    await Promise.all([waitUntilSynced(a), waitUntilSynced(b)]);
    await Promise.all([a.waitForTimeout(2_000), b.waitForTimeout(2_000)]);

    const before = await Promise.all([a, b].map((page) => page.evaluate(() => {
      const target = window as Window & { __segodnyaSyncDiagnostics?: { snapshot: () => Record<string, number> } };
      return target.__segodnyaSyncDiagnostics?.snapshot();
    })));
    expect(before.every(Boolean)).toBe(true);
    await Promise.all([a, b].map((page) => expect(page.locator("#cloudBtn")).toHaveAttribute("data-sync-kind", "online")));

    await Promise.all([a.waitForTimeout(10 * 60_000), b.waitForTimeout(10 * 60_000)]);

    const after = await Promise.all([a, b].map((page) => page.evaluate(() => {
      const target = window as Window & { __segodnyaSyncDiagnostics?: { snapshot: () => Record<string, number> } };
      return target.__segodnyaSyncDiagnostics?.snapshot();
    })));
    for (let index = 0; index < 2; index += 1) {
      expect(after[index]?.transactionCommits).toBe(before[index]?.transactionCommits);
      expect(after[index]?.transactionAttempts).toBe(before[index]?.transactionAttempts);
      expect(after[index]?.reads).toBe(before[index]?.reads);
      expect(after[index]?.stateEvents).toBe(before[index]?.stateEvents);
      expect(after[index]?.syncStarts).toBe(before[index]?.syncStarts);
      expect(after[index]?.statusTransitions).toBe(before[index]?.statusTransitions);
      await expect([a, b][index].locator("#cloudBtn")).toHaveAttribute("data-sync-kind", "online");
    }
  } finally {
    await Promise.all([contextA.close(), contextB.close()]);
  }
});

test('legacy local metadata, reconnect and reopening keep data and expose no duplicate listeners', async ({browser},testInfo)=>{
  test.setTimeout(120000);
  const contexts=await Promise.all([browser.newContext({serviceWorkers:'block'}),browser.newContext({serviceWorkers:'block'})]);
  try {
    const a=await contexts[0].newPage(),b=await contexts[1].newPage();
    await a.addInitScript(()=>{if(!localStorage.getItem('synthetic-seeded')){localStorage.setItem('synthetic-seeded','1');localStorage.setItem('segodnya_app_v0_7',JSON.stringify({tasks:[{id:'legacy-synthetic',title:'Synthetic legacy task',updatedAt:100,recurrence:{type:'none',days:[]},manualRank:null,inbox:true}],tombstones:{}}))}});
    await a.goto('/');await b.goto('/');
    a.once('dialog',d=>void d.accept());
    await a.evaluate(()=>(window as unknown as {__segodnya:{prepareGoogleAccount:()=>boolean}}).__segodnya.prepareGoogleAccount());
    const email=`legacy-${Date.now()}@example.test`;
    await signInWithEmulatedGoogle(a,email);await waitUntilSynced(a);
    await signInWithEmulatedGoogle(b,email);await waitUntilSynced(b);await b.locator('.rail [data-view="all"]').click();
    await expect(b.locator('.task-title',{hasText:'Synthetic legacy task'})).toBeVisible();
    await createAllTask(b,'Synthetic after upgrade');await a.locator('.rail [data-view="all"]').click();
    await expect(a.locator('.task-title',{hasText:'Synthetic after upgrade'})).toBeVisible();
    await contexts[1].setOffline(true);await createAllTask(b,'Synthetic queued task');
    await contexts[1].setOffline(false);
    await expect(a.locator('.task-title',{hasText:'Synthetic queued task'})).toBeVisible({timeout:20000});
    await b.close();
    await a.waitForTimeout(5000);
    const reopened=await contexts[1].newPage();await reopened.goto('/');await waitUntilSynced(reopened);await reopened.locator('.rail [data-view="all"]').click();
    await expect(reopened.locator('.task-title',{hasText:'Synthetic legacy task'})).toBeVisible();
    await a.reload();await waitUntilSynced(a);
    await a.waitForTimeout(5000);
    const report=(p:Page)=>p.evaluate(()=>(window as unknown as {__segodnyaSyncDiagnostics:{report:()=>{counters:Record<string,number>;current:Record<string,number>}}}).__segodnyaSyncDiagnostics.report());
    const readsBeforeRetry=(await report(a)).counters.reads;
    await a.evaluate(()=>{
      const retry=(window as unknown as {__segodnyaRetrySync:()=>void}).__segodnyaRetrySync;
      retry(); retry(); retry();
    });
    await expect.poll(async ()=>(await report(a)).counters.reads).toBe(readsBeforeRetry+1);
    await waitUntilSynced(a);
    const before=await Promise.all([a,reopened].map(report));
    await a.waitForTimeout(30000);
    const after=await Promise.all([a,reopened].map(report));
    for(let i=0;i<2;i++){expect(after[i].counters.transactionCommits).toBe(before[i].counters.transactionCommits);expect(after[i].current.activeStateListeners).toBe(1);expect(after[i].current.activeConnectionListeners).toBe(1)}
    const {writeFile}=await import('node:fs/promises');const reportPath=testInfo.outputPath('legacy-diagnostics.json');await writeFile(reportPath,JSON.stringify({before,after},null,2));await testInfo.attach('legacy-diagnostics.json',{path:reportPath,contentType:'application/json'});
    await reopened.close();await a.waitForTimeout(5000);
    const singleBefore=await report(a);await a.waitForTimeout(30000);const singleAfter=await report(a);
    expect(singleAfter.counters.transactionCommits).toBe(singleBefore.counters.transactionCommits);expect(singleAfter.counters.statusTransitions).toBe(singleBefore.counters.statusTransitions);
    const singlePath=testInfo.outputPath('single-client.json');await writeFile(singlePath,JSON.stringify({singleBefore,singleAfter},null,2));
    await expect(a.locator('#cloudBtn')).toHaveAttribute('data-sync-kind', 'online');
  }finally{await Promise.all(contexts.map(c=>c.close()))}
});

test('diagnostic matrix with serial startup and ten minute post-mutation observation',async({browser},testInfo)=>{
  test.setTimeout(20*60_000);
  const pairs:{operation:string;contexts:Awaited<ReturnType<typeof browser.newContext>>[];pages:Page[]}[]=[];
  const report=(p:Page)=>p.evaluate(()=>(window as unknown as {__segodnyaSyncDiagnostics:{report:()=>{counters:Record<string,number>;current:Record<string,number>}}}).__segodnyaSyncDiagnostics.report());
  const save=async(name:string,value:unknown)=>{const {writeFile}=await import('node:fs/promises');const file=testInfo.outputPath(name);await writeFile(file,JSON.stringify(value,null,2));await testInfo.attach(name,{path:file,contentType:'application/json'})};
  try {
    for(const operation of ['create','edit','complete','delete']){
      const contexts=await Promise.all([browser.newContext({serviceWorkers:'block'}),browser.newContext({serviceWorkers:'block'})]);
      const pair={operation,contexts,pages:[] as Page[]};pairs.push(pair);
      const email=`matrix-${operation}-${Date.now()}@example.test`;
      for(const context of contexts){const p=await context.newPage();pair.pages.push(p);await p.goto('/');await signInWithEmulatedGoogle(p,email);await waitUntilSynced(p);await p.locator('.rail [data-view="all"]').click()}console.log('matrix: connected pair '+operation);
    }
    await pairs[0].pages[0].waitForTimeout(60000);
    for(const {operation,pages} of pairs){
      console.log('matrix: mutation '+operation);
      await createAllTask(pages[0],'Synthetic matrix task');
      await expect(pages[1].locator('.task-title',{hasText:'Synthetic matrix task'})).toBeVisible({timeout:20000});
      if(operation==='edit'){await pages[1].locator('#allList .task-more summary').first().click();await pages[1].locator('[data-action="edit"]').first().click();await pages[1].locator('#editTitle').fill('Synthetic matrix edited');await pages[1].locator('#saveTaskTop').click();await expect(pages[0].locator('.task-title',{hasText:'Synthetic matrix edited'})).toBeVisible({timeout:20000})}
      if(operation==='complete'){await pages[1].locator('[data-action="done"]').first().click();await pages[0].locator('#allView [data-filter=done]').click();await expect(pages[0].locator('#allList .task').first()).toHaveClass(/done/,{timeout:20000})}
      if(operation==='delete'){await pages[1].locator('#allList .task-more summary').first().click();await pages[1].locator('[data-action="delete-row"]').first().click();await pages[1].locator('dialog[aria-labelledby=removal-heading]').getByRole('button',{name:'Удалить',exact:true}).click();await expect(pages[0].locator('.task-title',{hasText:'Synthetic matrix task'})).toHaveCount(0,{timeout:20000})}
      await Promise.all(pages.map(waitUntilSynced));
    }
    await pairs[0].pages[0].waitForTimeout(5000);
    const snapshots=()=>Promise.all(pairs.map(async p=>({operation:p.operation,reports:(await Promise.all(p.pages.map(report))).map(r=>({counters:r.counters,current:r.current}))})));
    const before=await snapshots();const samples=[];
    for(let minute=1;minute<=10;minute++){await pairs[0].pages[0].waitForTimeout(60000);samples.push({minute,states:await snapshots()});console.log(JSON.stringify({matrixMinute:minute,counters:samples.at(-1)!.states.map(s=>({operation:s.operation,clients:s.reports.map(r=>r.counters)}))}));await save('matrix-progress.json',{before,samples})}
    const after=samples.at(-1)!.states;
    for(let j=0;j<4;j++)for(let i=0;i<2;i++){
      for(const key of ['stateEvents','transactionAttempts','transactionCommits','statusTransitions'])expect(after[j].reports[i].counters[key],`${pairs[j].operation}:${i}:${key}`).toBe(before[j].reports[i].counters[key]);
      expect(after[j].reports[i].current.activeStateListeners).toBe(1);expect(after[j].reports[i].current.activeConnectionListeners).toBe(1);
      await expect(pairs[j].pages[i].locator('#cloudBtn')).toHaveAttribute('data-sync-kind', 'online');
    }
  }finally{await save('matrix-final.json',await Promise.all(pairs.map(async p=>({operation:p.operation,reports:await Promise.all(p.pages.map(page=>report(page).catch(()=>null)))}))));await Promise.all(pairs.flatMap(p=>p.contexts).map(c=>c.close()))}
});

test("two emulator clients sync create, edit, complete, restore and delete after redesign", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const email = "redesign-sync-" + Date.now() + "@example.test";
  const title = "Задача до изменений " + Date.now();
  await page.goto("/");
  await signInWithEmulatedGoogle(page, email);
  await waitUntilSynced(page);
  const contextB = await browser.newContext({ serviceWorkers: "block" });
  try {
    const clientB = await contextB.newPage();
    await clientB.goto("/");
    await signInWithEmulatedGoogle(clientB, email);
    await waitUntilSynced(clientB);
    await clientB.locator(".rail [data-view=\"all\"]").click();
    await createAllTask(page, title);
    await expect(clientB.locator("#allList .task-title", { hasText: title })).toBeVisible({ timeout: 20_000 });
    await clientB.locator("#allList .task").filter({ hasText: title }).locator(".task-more summary").click();
    await clientB.locator("#allList .task").filter({ hasText: title }).locator('[data-action="edit"]').first().click();
    await clientB.locator("#editTitle").fill(title + " изменена");
    await clientB.locator("#saveTaskTop").click();
    await expect(page.locator("#allList .task-title", { hasText: title + " изменена" })).toBeVisible({ timeout: 20_000 });
    await page.locator("#allList .task").filter({ hasText: title + " изменена" }).locator('[data-action="done"]').click();
    await clientB.locator("#allView [data-filter=done]").click();
    await expect(clientB.locator("#allList .task-title", { hasText: title + " изменена" })).toBeVisible({ timeout: 20_000 });
    await clientB.locator("#allList .task").filter({ hasText: title + " изменена" }).locator('[data-action="done"]').click();
    await clientB.locator("#allView [data-filter=active]").click();
    await expect(page.locator("#allList .task-title", { hasText: title + " изменена" })).toBeVisible({ timeout: 20_000 });
    await page.locator("#allList .task").filter({ hasText: title + " изменена" }).locator(".task-more summary").click();
    await page.locator("#allList .task").filter({ hasText: title + " изменена" }).locator('[data-action="delete-row"]').click();
    await page.locator("dialog[aria-labelledby=removal-heading]").getByRole("button", { name: "Удалить", exact: true }).click();
    await expect(clientB.locator("#allList .task-title", { hasText: title + " изменена" })).toHaveCount(0, { timeout: 20_000 });
    await Promise.all([waitUntilSynced(page), waitUntilSynced(clientB)]);
  } finally {
    await contextB.close();
  }
});
