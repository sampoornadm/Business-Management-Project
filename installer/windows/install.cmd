@echo off
rem Double-click this. Bypasses PowerShell's default "running scripts is disabled" policy for this one script only.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
