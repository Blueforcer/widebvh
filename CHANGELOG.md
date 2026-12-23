# Changelog

## Unreleased

- The forest example shows a calm picture from the first frame on and while walking: the light is split into a sharp and a
  soft part, the soft one is denoised, and the result moves along with the camera. Once the camera rests it still
  becomes the exact picture.
- Corrected the rays per second of the integrated Radeon in the benchmark, they were ten times too high. The test browser
  reported the ticks of the card instead of nanoseconds, and a tick of that card is 10 ns. The numbers of the GeForce and
  how the libraries compare on either card stay the same.

## 0.1.0

First release: builder with workers, WGSL traversal, instances, refit, raycast on the processor.
