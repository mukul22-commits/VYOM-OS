/* Shared gesture-engine types (worker removed — inference runs on main thread;
   see bus.ts for the MediaPipe nested-worker limitation note). */

export interface WorkerLandmark {
  x: number;
  y: number;
  z: number;
}

export interface WorkerHand {
  landmarks: WorkerLandmark[];
  score: number;
  handedness: string;
}