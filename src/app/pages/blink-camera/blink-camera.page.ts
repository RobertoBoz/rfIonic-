// src/app/pages/blink-camera/blink-camera.page.ts
import { Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule, DecimalPipe } from '@angular/common';
import { IonicModule } from '@ionic/angular';

import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-webgl';
import * as faceLandmarksDetection from '@tensorflow-models/face-landmarks-detection';
import { Filesystem, Directory } from '@capacitor/filesystem';


type Landmark = { x: number; y: number; z?: number };

const { SupportedModels } = faceLandmarksDetection;

@Component({
  selector: 'app-blink-camera',
  standalone: true,
  imports: [IonicModule, CommonModule, DecimalPipe],
  templateUrl: './blink-camera.page.html',
  styleUrls: ['./blink-camera.page.scss'],
})
export class BlinkCameraPage implements OnInit, OnDestroy {
  @ViewChild('videoEl', { static: true }) videoEl!: ElementRef<HTMLVideoElement>;
  @ViewChild('overlayCanvas', { static: true }) overlayCanvas!: ElementRef<HTMLCanvasElement>;

  // UI / estado
  earLeft = 0;
  earRight = 0;
  blinkCount = 0;
  justCaptured = false;
  photoDataUrl: string | null = null;

  // Streams / modelo
  private stream?: MediaStream;
  private model?: faceLandmarksDetection.FaceLandmarksDetector;
  private rafId?: number;

  // Parámetros de parpadeo
  private EAR_THRESHOLD = 0.20;             // EAR por debajo => ojo cerrado
  private FRAMES_FOR_BLINK = 2;             // nº de frames mínimos con ojo cerrado para contar parpadeo
  private DOUBLE_BLINK_WINDOW_MS = 2000;    // ventana de tiempo para 2 parpadeos (2 s)
  private lowEarFrames = 0;
  private blinkedRecently = false;
  private lastBlinkTs = 0;

  async ngOnInit(): Promise<void> {
    await tf.setBackend('webgl');
    await tf.ready();
    await this.loadModel();
    // Opcional: iniciar automáticamente
    // await this.start();
  }

  ngOnDestroy(): void {
    this.stop();
  }

  private async loadModel(): Promise<void> {
    this.model = await faceLandmarksDetection.createDetector(
      SupportedModels.MediaPipeFaceMesh,
      {
        runtime: 'tfjs',
        refineLandmarks: true,
      } as any
    );
  }

  async start(): Promise<void> {
    try {
      this.justCaptured = false;
      this.photoDataUrl = null;

      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      const video = this.videoEl.nativeElement;
      video.srcObject = this.stream;
      await video.play();

      // Ajustar canvas al tamaño real del video
      const canvas = this.overlayCanvas.nativeElement;
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;

      this.loop();
    } catch (e) {
      console.error('No se pudo iniciar la cámara', e);
    }
  }

  stop(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = undefined;

    if (this.stream) {
      this.stream.getTracks().forEach(t => t.stop());
      this.stream = undefined;
    }
  }

  // Bucle principal de detección
  private loop = async (): Promise<void> => {
    this.rafId = requestAnimationFrame(this.loop);

    if (!this.model) return;

    const video = this.videoEl.nativeElement;
    if (video.readyState < 2) return;

    const faces = await this.model.estimateFaces(video, { flipHorizontal: true });
    const ctx = this.overlayCanvas.nativeElement.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

    if (faces.length > 0) {
      const face = faces[0] as any;
      const kps = face.keypoints as Landmark[]; // 468 puntos

      // Ojo izquierdo y derecho (índices MediaPipe FaceMesh)
      const leftEAR = this.computeEAR(kps, 33, 133, 160, 144, 158, 153);
      const rightEAR = this.computeEAR(kps, 362, 263, 385, 380, 387, 373);
      this.earLeft = leftEAR;
      this.earRight = rightEAR;

      // Dibujo opcional
      this.drawEye(ctx, kps, [33, 133, 160, 144, 158, 153]);
      this.drawEye(ctx, kps, [362, 263, 385, 380, 387, 373]);

      // Detección
      const earAvg = (leftEAR + rightEAR) / 2;
      if (earAvg < this.EAR_THRESHOLD) {
        this.lowEarFrames++;
      } else {
        if (this.lowEarFrames >= this.FRAMES_FOR_BLINK) {
          this.registerBlink();
        }
        this.lowEarFrames = 0;
      }
    }
  };

  private registerBlink(): void {
    const now = Date.now();
    if (!this.blinkedRecently) {
      // Primer parpadeo
      this.blinkedRecently = true;
      this.lastBlinkTs = now;
      this.blinkCount = 1;

      // Reset si no llega el segundo parpadeo a tiempo
      setTimeout(() => {
        if (Date.now() - this.lastBlinkTs >= this.DOUBLE_BLINK_WINDOW_MS) {
          this.blinkedRecently = false;
          this.blinkCount = 0;
        }
      }, this.DOUBLE_BLINK_WINDOW_MS + 100);

      return;
    }

    // Segundo parpadeo dentro de la ventana
    if (now - this.lastBlinkTs <= this.DOUBLE_BLINK_WINDOW_MS) {
      this.blinkCount = 2;
      this.blinkedRecently = false;
      void this.takePhoto();
    } else {
      // Fuera de ventana: reinicia el conteo
      this.lastBlinkTs = now;
      this.blinkCount = 1;
    }
  }

  private computeEAR(
    kps: Landmark[],
    p1: number, p4: number, // extremos horizontales
    p2: number, p6: number, // vertical 1
    p3: number, p5: number  // vertical 2
  ): number {
    const P1 = kps[p1], P4 = kps[p4];
    const P2 = kps[p2], P6 = kps[p6];
    const P3 = kps[p3], P5 = kps[p5];

    const dist = (a: Landmark, b: Landmark) => {
      const dx = (a.x - b.x);
      const dy = (a.y - b.y);
      return Math.hypot(dx, dy);
    };

    return (dist(P2, P6) + dist(P3, P5)) / (2.0 * dist(P1, P4));
  }

  private drawEye(ctx: CanvasRenderingContext2D, kps: Landmark[], idxs: number[]): void {
    ctx.save();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#00ff99';
    ctx.fillStyle = '#00ff99';
    for (const i of idxs) {
      const p = kps[i];
      ctx.beginPath();
      ctx.arc(p.x * ctx.canvas.width, p.y * ctx.canvas.height, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private async takePhoto(): Promise<void> {
    const video = this.videoEl.nativeElement;

    const cap = document.createElement('canvas');
    cap.width = video.videoWidth;
    cap.height = video.videoHeight;
    const cctx = cap.getContext('2d');
    if (!cctx) return;

    cctx.drawImage(video, 0, 0, cap.width, cap.height);

    this.photoDataUrl = cap.toDataURL('image/jpeg', 0.92);
    this.justCaptured = true;
    setTimeout(() => (this.justCaptured = false), 2000);

    // (Opcional) Guardar en el dispositivo
    try {
      if (this.photoDataUrl) {
        const base64 = this.photoDataUrl.split(',')[1] ?? '';
        await Filesystem.writeFile({
          path: `blink_${Date.now()}.jpg`,
          data: base64,
          directory: Directory.Data, // o Directory.External en Android
        });
      }
    } catch (e) {
      console.warn('No se pudo guardar la foto:', e);
    }
  }
}
