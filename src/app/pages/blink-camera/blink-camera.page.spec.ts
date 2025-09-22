import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BlinkCameraPage } from './blink-camera.page';

describe('BlinkCameraPage', () => {
  let component: BlinkCameraPage;
  let fixture: ComponentFixture<BlinkCameraPage>;

  beforeEach(() => {
    fixture = TestBed.createComponent(BlinkCameraPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
