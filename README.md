# Сегодня · Segodnya

Segodnya is a Russian-language personal planner for tasks, a calendar, habits,
notes, reminders and timed focus sessions. This independent source snapshot is
based on web and Android release **1.1.16 (144)**.

## Run locally

Requires Node.js 24 and npm. From the project root:

```sh
npm ci
npm run dev -- --host 127.0.0.1
npm run verify
```

Open the URL Vite prints. Start in guest mode and use synthetic tasks only.
The development build points to demo Firebase namespaces and local emulators,
not the production Firebase project. Production delivery and push are not
configured in this snapshot. No live credentials are needed or supplied.

## Android debug build

Install JDK 21 and Android Studio with the Android SDK requested by
`android/variables.gradle`, then run:

```sh
npm run android:sync
cd android
./gradlew assembleDebug
```

Windows: use `gradlew.bat assembleDebug`. The debug snapshot has a separate
application ID. It is not a production update and cannot replace the installed
release. Never copy a production signing key or cloud credential into this tree.

## Layout

- `src/`: planner features, shared business logic, and platform adapters.
- `android/`: Capacitor Android shell, background timers, reminders and tests.
- `e2e-segodnya/`: browser interaction and regression scenarios.
- `push-server/`, `downloads-server/`: supporting service source, without live
  deployment credentials or configuration.

## License

The Segodnya source is offered under Apache-2.0. Included third-party tooling
retains its own notices and terms. Dependencies remain under their respective
upstream licenses.
