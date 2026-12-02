import cv2 as cv
import numpy as np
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
        mid_x = int((face[4] + face[6]) / 2)
        mid_y = int((face[5] + face[7]) / 2)
        norm_x = (mid_x / size[0]) * 2.0 - 1.0
        norm_y = (mid_y / size[1]) * 2.0 - 1.0
        send_to_browser({"detected": True, "x": norm_x, "y": norm_y})
        eye_dist_px = float(np.hypot(face[6] - face[4], face[7] - face[5]))
        cv.rectangle(frame, (x, y), (x + w, y + h), (0, 255, 0), 2)
        cv.circle(frame, right_eye, 4, (255, 0, 0), -1)
        cv.circle(frame, left_eye, 4, (255, 0, 0), -1)
        cv.circle(frame, (mid_x, mid_y), 5, (0, 0, 255), -1)
        cv.putText(
            frame,
            f"srodek=({mid_x},{mid_y}) odleglosc={eye_dist_px:.1f}px",
            (10, 30),
            cv.FONT_HERSHEY_SIMPLEX,
            0.7,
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
