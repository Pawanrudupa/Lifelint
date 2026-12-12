export interface TempNextApp {
  tmpRoot: string;
  appDir: string;
  nextBin: string;
  cleanup: () => void;
}

export function createTempNextApp(prefix?: string): TempNextApp;
