import { connectFirestoreEmulator, getFirestore, type Firestore } from "firebase/firestore";
import { firebaseApp } from "./firebaseCore";

const emulatorHost = import.meta.env.VITE_FIRESTORE_EMULATOR_HOST;
const emulatorPort = Number(import.meta.env.VITE_FIRESTORE_EMULATOR_PORT || 8080);
export const firestore: Firestore | null = firebaseApp ? getFirestore(firebaseApp) : null;
if (firestore && emulatorHost) connectFirestoreEmulator(firestore, emulatorHost, emulatorPort);
