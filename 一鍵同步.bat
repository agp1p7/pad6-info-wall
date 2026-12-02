@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在同步家庭資訊牆到 GitHub Pages...
git add -A
git commit -m "Update info wall %date% %time%"
git push
echo.
echo 同步完成！約 30 秒後在小米平板重新整理即可看到最新版本。
echo 網址：https://agp1p7.github.io/pad6-info-wall/
pause
