# Pixelvaerk Image Upscaler

Pixelvaerk is a free, private image upscaler that runs entirely in your browser. It uses the non-generative **Swin2SR real-world x4 PSNR** model to reconstruct sharper detail without sending your image to an image-generation API.

<img width="3777" height="1602" alt="image" src="https://github.com/user-attachments/assets/5ed579ea-f91e-4bb7-9156-891680ff6ce4" />


## Features

- 2×, 4×, 8×, 16×, and 32× output options
- Native 4× Swin2SR super-resolution in full FP32 precision
- A second tiled Swin2SR pass for 16× and 32× large-output modes
- WebGPU acceleration with an automatic WASM fallback
- Overlapping tile processing to reduce seams
- Exact output dimensions and preserved transparency
- Before/after comparison and lossless PNG download
- No image uploads, API key, account, or per-image fee

## Use the web app

[Open Pixelvaerk on GitHub Pages](https://cc-bit87.github.io/pixelvaerk-upscaler/)

The first upscale downloads the model to the browser cache. Processing speed depends on the source image, selected scale, browser, and available GPU or CPU performance.

## Run locally

Requirements: Node.js 22.13 or newer.

```bash
npm ci
npm run dev:pages
```

Create a production build with:

```bash
npm run build:pages
npm run preview:pages
```

No environment variables are required.

## How scaling works

Swin2SR performs each trained reconstruction at the model's native 4× scale. A 2× result is produced by high-quality reduction from the first reconstruction, while 4× uses it directly and 8× enlarges it deterministically. For 16× and 32×, Pixelvaerk runs the reconstructed 4× result through a second tiled Swin2SR pass to create a true 16× detail stage. The 16× export uses that result directly; 32× adds a final deterministic 2× enlargement.

Large outputs are limited to 8192 pixels per side and 64 megapixels. The app explains the exact requested size and suggests the highest safe scale when an image is too large for 16× or 32× processing.

The model is loaded through [Transformers.js](https://huggingface.co/docs/transformers.js) from [onnx-community/swin2SR-realworld-sr-x4-64-bsrgan-psnr-ONNX](https://huggingface.co/onnx-community/swin2SR-realworld-sr-x4-64-bsrgan-psnr-ONNX), which is published under the Apache 2.0 license.

## Privacy

Selected images stay in the browser. The app downloads model files from Hugging Face, but it does not upload the selected image to Pixelvaerk, OpenRouter, or another inference API.

## License

The application source is released under the [MIT License](LICENSE). Third-party libraries and model weights retain their own licenses.
