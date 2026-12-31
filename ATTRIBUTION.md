# Attribution & License

This application uses **[tinyasr](https://github.com/dkaraush/tinyasr)** (commit `c2e03f2`) for on-device speech recognition in WebAssembly.

- **tinyasr & Models (`hi-mr-ur.tzf.gz`)**: Licensed under the [Apache License 2.0](./LICENSE).
- **Model Training Corpus**: Models were trained primarily on [YODAS v3](https://huggingface.co/datasets/espnet/yodas3) (ESPnet, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)), a corpus of Creative Commons-licensed YouTube audio; see the dataset card for per-source attribution.
- **Voice Activity Detection (`silero_vad.onnx.gz`)**: Uses [Silero VAD](https://github.com/snakers4/silero-vad) (MIT License).
