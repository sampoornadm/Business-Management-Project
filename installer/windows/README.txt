Business Management Platform - Windows test install
====================================================

This is a test copy of the application. It starts with no business data, only demo users.

What you need
-------------
- Windows 10 or 11 on an Intel or AMD processor (64-bit).
- About 15 GB of free disk space.
- Docker Desktop: https://www.docker.com/products/docker-desktop/
  Install it, restart if it asks, open it once and accept its terms.
  Leave "Start Docker Desktop when you sign in" switched on in its settings
  if you want the application to come back by itself after a restart.

Install
-------
1. Unzip this whole package into a folder, for example C:\BMP-Test.
   Keep the folder: the data and passwords live there.
2. Double-click install.cmd. If Windows SmartScreen warns about it, choose
   "More info", then "Run anyway".
3. The first run takes several minutes. When it finishes, it opens the
   application in your browser and shows the password for the demo users.

Signing in
----------
Open http://localhost:3000 on this computer.
Users: superadmin@bmp.local, admin@bmp.local, tender.manager@bmp.local,
estimator@bmp.local, purchase.manager@bmp.local, accounts@bmp.local,
project.manager@bmp.local, viewer@bmp.local.
The password is shown at the end of the install. It is also the
SEED_USER_PASSWORD line in the .env file in this folder.

Emails the application sends (password resets etc.) are not really sent.
They appear at http://localhost:8025.

What does not work in this test install
---------------------------------------
- SAIL ISP portal bid fill and comparative statements: these need the
  application to run outside Docker. The buttons show an error.
- The application opens only on this computer, not from other computers.
- AI features (reading tender documents, suggestions) need Ollama installed
  on this computer (https://ollama.com) with the models
  llama3.1:8b, bge-m3 and qwen3:4b. Everything else works without it.

Everyday use
------------
The application starts by itself whenever Docker Desktop is running.
Open a terminal (PowerShell) in this folder for these:
  Stop:        docker compose stop
  Start:       docker compose start
  Logs:        docker compose logs server web
  New version: replace images.tar with the new one and double-click install.cmd.
               Your data and passwords are kept.
  Remove everything, including all data:
               docker compose down -v
               then delete this folder.
