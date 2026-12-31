export type Cue = {
  label: string;
  time: number;
  color: string;
};

export type Track = {
  id: string;
  name: string;
  bpm: number;
  key: string;
  camelot: string;
  duration: number;
  confidence: number;
  cues: Cue[];
  bytes: ArrayBuffer;
  mime: string;
  date: number;
};

const DB = 'mix-and-key';
const STORE = 'canciones';
const DB_VERSION = 2;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(STORE)) {
        database.createObjectStore(STORE, {
          keyPath: 'id'
        });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error || new Error('Error abriendo la biblioteca'));
    };

    request.onblocked = () => {
      reject(new Error('Cierra otras pestañas de Mix & Key e inténtalo nuevamente.'));
    };
  });
}

export async function allTracks(): Promise<Track[]> {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readonly');
    const request = transaction.objectStore(STORE).getAll();

    request.onsuccess = () => {
      const result = (request.result as Track[]).sort(
        (a, b) => b.date - a.date
      );

      resolve(result);
    };

    request.onerror = () => {
      reject(request.error);
    };

    transaction.oncomplete = () => {
      db.close();
    };

    transaction.onerror = () => {
      db.close();
      reject(transaction.error);
    };
  });
}

export async function saveTrack(t: Track): Promise<void> {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite');

    transaction.objectStore(STORE).put(t);

    transaction.oncomplete = () => {
      db.close();
      resolve();
    };

    transaction.onerror = () => {
      db.close();
      reject(transaction.error || new Error('No se pudo guardar la canción'));
    };

    transaction.onabort = () => {
      db.close();
      reject(transaction.error || new Error('Se canceló el guardado'));
    };
  });
}

export async function removeTrack(id: string): Promise<void> {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite');

    transaction.objectStore(STORE).delete(id);

    transaction.oncomplete = () => {
      db.close();
      resolve();
    };

    transaction.onerror = () => {
      db.close();
      reject(transaction.error || new Error('No se pudo eliminar la canción'));
    };

    transaction.onabort = () => {
      db.close();
      reject(transaction.error);
    };
  });
}
