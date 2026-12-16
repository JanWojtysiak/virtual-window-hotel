import cv2 as cv
from head_depth import HeadDepthEstimator
from websocket import send_to_browser, start_ws_server


opencv_python_version = lambda str_version: tuple(map(int, (str_version.split("."))))
assert opencv_python_version(cv.__version__) >= opencv_python_version("5.0.0"), (
    "Please install latest opencv-python for benchmark: python3 -m pip install --upgrade opencv-python"
)

size = (640, 360)

detector = cv.FaceDetectorYN.create(
    "face_detection_yunet_2026may.onnx",
    "",
    size,
    score_threshold=0.8,
)

cap = cv.VideoCapture(0)
start_ws_server()
depth_estimator = HeadDepthEstimator()

# Odczytywanie kamerki

while True:
    ret, frame = cap.read()
    if not ret:
        break
    frame = cv.resize(frame, size)
    frame = cv.flip(frame, 1)
    _, faces = detector.detect(frame)

    if faces is not None:
        face = max(faces, key=lambda f: f[2] * f[3])
        x, y, w, h = face[:4].astype(int)
        right_eye = (int(face[4]), int(face[5]))
        left_eye = (int(face[6]), int(face[7]))
        nose = (int(face[8]), int(face[9]))
        right_mouth = (int(face[10]), int(face[11]))
        left_mouth = (int(face[12]), int(face[13]))

        mid_x_f = float((face[4] + face[6]) * 0.5)
        mid_y_f = float((face[5] + face[7]) * 0.5)
        mid_x = int(mid_x_f)
        mid_y = int(mid_y_f)
        norm_x = (mid_x_f / size[0]) * 2.0 - 1.0
        norm_y = (mid_y_f / size[1]) * 2.0 - 1.0

        estimate = depth_estimator.update(face)
        send_to_browser(
            {
                "detected": True,
                "x": norm_x,
                "y": norm_y,
                "eyeDist": estimate.eye_dist,
            }
        )

        cv.rectangle(frame, (x, y), (x + w, y + h), (0, 255, 0), 2)
        cv.circle(frame, right_eye, 4, (255, 0, 0), -1)
        cv.circle(frame, left_eye, 4, (255, 0, 0), -1)
        cv.circle(frame, nose, 4, (0, 255, 0), -1)
        cv.circle(frame, right_mouth, 3, (255, 255, 0), -1)
        cv.circle(frame, left_mouth, 3, (255, 255, 0), -1)
        cv.circle(frame, (mid_x, mid_y), 5, (0, 0, 255), -1)

        lock_tag = " [Z-LOCK]" if estimate.frozen else ""
        cv.putText(
            frame,
            f"srodek=({mid_x},{mid_y}) Z={estimate.eye_dist:.1f}px (raw={estimate.raw_eye_dist:.1f}){lock_tag}",
            (10, 30),
            cv.FONT_HERSHEY_SIMPLEX,
            0.55,
            (0, 255, 255),
            2,
        )
    else:
        send_to_browser({"detected": False})

    cv.imshow("twarz", frame)
    if cv.waitKey(1) & 0xFF == ord("q"):
        break
cap.release()
cv.destroyAllWindows()
