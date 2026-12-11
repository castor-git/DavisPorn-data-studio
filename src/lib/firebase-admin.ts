import {getApps, initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with {type: 'json'};

const targetAppName = `firebase-admin-${firebaseConfig.projectId}`;
const adminApp =
  getApps().find((app) => app.options.projectId === firebaseConfig.projectId || app.name === targetAppName) ??
  initializeApp(
    {
      projectId: firebaseConfig.projectId,
    },
    getApps().length ? targetAppName : undefined,
  );

export const adminAuth = getAuth(adminApp);
