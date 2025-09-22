import { Routes } from '@angular/router';
import { BlinkCameraPage } from './pages/blink-camera/blink-camera.page';
export const routes: Routes = [
  { path: '', redirectTo: 'blink', pathMatch: 'full' },
  { path: 'blink', component: BlinkCameraPage },
];