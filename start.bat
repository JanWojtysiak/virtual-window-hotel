@echo off
setlocal

echo Starting head-tracking (Python)...
start "Head Tracking" /D "%~dp0head-tracking" cmd /k python face_detection.py

echo Starting web app (Docker Compose)...
cd /d "%~dp0"
docker compose up
