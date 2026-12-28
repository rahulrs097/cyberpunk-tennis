# Body tracking model

`pose_landmarker_lite.task` is Google's MediaPipe Pose Landmarker (lite,
float16, version 1), unchanged, from
https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task
(Apache License 2.0, like the MediaPipe runtime in `vendor/mediapipe`; see
its LICENSE). It is used only by the camera swing trial in Practice
(`js/camswing.js`), runs in the browser, and is fetched only when that trial
is started.

`vendor/mediapipe` holds `@mediapipe/tasks-vision` 1.5.0 from npm:
`vision_bundle.mjs` and the `wasm/vision_wasm_module_internal` loader and binary (the ES module build, for the tracking worker).
