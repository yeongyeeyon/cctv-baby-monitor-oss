@echo off
echo ========================================
echo   Git Repository Initialization
echo ========================================
echo.

git init
git add .
git commit -m "Initial commit - CCTV Baby Monitor"

echo.
echo ========================================
echo   Git repository initialized!
echo ========================================
echo.
echo Next steps:
echo 1. Create a repository on GitHub
echo 2. Run: git remote add origin YOUR_GITHUB_URL
echo 3. Run: git push -u origin main
echo.
pause
