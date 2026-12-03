import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkImageResolutionQuality,
  DEFAULT_OCR_JPEG_QUALITY,
  DEFAULT_OCR_MAX_DIMENSION_PX,
  LOW_QUALITY_IMAGE_WARNING,
  MIN_OCR_SHORT_SIDE_PX,
} from './imageResize.ts';

test('checkImageResolutionQuality flags images with shortest side below 800px and uses balanced 1600px upload target', () => {
  assert.equal(MIN_OCR_SHORT_SIDE_PX, 800);
  assert.equal(DEFAULT_OCR_MAX_DIMENSION_PX, 1600);
  assert.equal(DEFAULT_OCR_JPEG_QUALITY, 0.86);

  const wideButShort = checkImageResolutionQuality(1557, 727);
  assert.equal(wideButShort.isLowResolution, true);
  assert.equal(wideButShort.shortSide, 727);
  assert.equal(wideButShort.warning, LOW_QUALITY_IMAGE_WARNING);

  const smallSquare = checkImageResolutionQuality(640, 480);
  assert.equal(smallSquare.isLowResolution, true);
  assert.equal(smallSquare.shortSide, 480);
  assert.equal(smallSquare.warning, LOW_QUALITY_IMAGE_WARNING);
});

test('checkImageResolutionQuality accepts images with shortest side >= 800px', () => {
  const highRes = checkImageResolutionQuality(1917, 878);
  assert.equal(highRes.isLowResolution, false);
  assert.equal(highRes.shortSide, 878);
  assert.equal(highRes.warning, null);

  const boundary = checkImageResolutionQuality(800, 800);
  assert.equal(boundary.isLowResolution, false);
  assert.equal(boundary.shortSide, 800);
  assert.equal(boundary.warning, null);
});

test('checkImageResolutionQuality handles invalid or zero dimensions safely', () => {
  const zero = checkImageResolutionQuality(0, 1000);
  assert.equal(zero.isLowResolution, false);
  assert.equal(zero.shortSide, 0);
  assert.equal(zero.warning, null);
});
