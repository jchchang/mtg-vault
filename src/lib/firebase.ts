/**
 * Firebase (Auth + Cloud Firestore) for login and cloud sync.
 * The web config below is public by design — access is enforced by Firestore security rules
 * (each user can only read/write users/{uid}/**), see firestore.rules.
 */
import { initializeApp } from 'firebase/app';
import { browserLocalPersistence, indexedDBLocalPersistence, initializeAuth } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';

export const firebaseConfig = {
  apiKey: 'AIzaSyBSdkY2a_9zcTqItzTb1QOZiufmrwDdpew',
  authDomain: 'mtg-vault-26z23.firebaseapp.com',
  projectId: 'mtg-vault-26z23',
  storageBucket: 'mtg-vault-26z23.firebasestorage.app',
  messagingSenderId: '729346105474',
  appId: '1:729346105474:web:bde196766cfd109588549b',
};

export const app = initializeApp(firebaseConfig);

// Email/password only → no popup/redirect resolver needed (smaller bundle, works in iOS home-screen apps).
export const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });

// Offline-first: reads come from the on-device cache instantly, writes queue while offline and sync later.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
