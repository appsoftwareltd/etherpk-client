#!/usr/bin/env bash
# Run what resources/installer.nsh writes to the registry, under Wine, and print the account's Path
# and the keys before and after an install, a second install and an uninstall. It builds two small
# installers from the script with the NSIS and Wine of nixpkgs, so it needs Nix, and nothing of Windows.
#
#   apps/desktop/scripts/installer-under-wine.sh [normal|long|middle|none]
#
# `long` starts with a Path too long to be read whole (it must be left as it is), `middle` with the
# app's folder already in it in other letters, `none` with no Path of the account's own.
set -euo pipefail
case_name="${1:-normal}"
here="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/etherpk-installer-XXXXXX")"
trap 'rm -rf "$work"' EXIT
cp "$here/resources/installer.nsh" "$work/"

harness() { # $1: install | uninstall
    {
        echo 'Unicode true'
        [ "$1" = uninstall ] && echo '!define BUILD_UNINSTALLER'
        echo '!define APP_EXECUTABLE_FILENAME "EtherPK.exe"'
        echo '!include "LogicLib.nsh"'
        echo '!macro _isUpdated _a _b _t _f'
        echo '  StrCmp "1" "0" `${_t}` `${_f}`'
        echo '!macroend'
        echo '!define isUpdated `"" isUpdated ""`'
        echo '!include "installer.nsh"'
        echo 'InstallDir "C:\EtherPK Test"'
        echo "OutFile \"t-$1.exe\""
        echo 'RequestExecutionLevel user'
        if [ "$1" = uninstall ]; then
            printf 'Section "un.x"\n  !insertmacro customUnInstall\nSectionEnd\n'
            printf 'Section "x"\n  CreateDirectory "$INSTDIR"\n  WriteUninstaller "$INSTDIR\\u.exe"\nSectionEnd\n'
        else
            printf 'Section "x"\n  !insertmacro customInstall\nSectionEnd\n'
        fi
    } > "$work/t-$1.nsi"
    (cd "$work" && nix shell nixpkgs#nsis -c makensis -WX -V1 "t-$1.nsi")
}
harness install
harness uninstall

cat > "$work/run.sh" <<'RUN'
set -u
export WINEPREFIX="$PWD/prefix" WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml="
unset DISPLAY WAYLAND_DISPLAY
w() { timeout 120 wine "$@"; }
path() { w reg query 'HKCU\Environment' /v Path 2>/dev/null | tr -d '\r' | grep -i ' Path ' | sed 's/^ *Path *REG_[A-Z_]* *//' || echo '(none)'; }
timeout 300 wineboot -i >/dev/null 2>&1
case "$1" in
    long) w reg add 'HKCU\Environment' /v Path /t REG_EXPAND_SZ /d "$(printf 'C:\\Long%.0s;' $(seq 1 120))" /f >/dev/null ;;
    middle) w reg add 'HKCU\Environment' /v Path /t REG_EXPAND_SZ /d 'C:\A;c:\etherpk test;C:\B;' /f >/dev/null ;;
    none) w reg delete 'HKCU\Environment' /v Path /f >/dev/null 2>&1 || true ;;
    *) w reg add 'HKCU\Environment' /v Path /t REG_EXPAND_SZ /d '%USERPROFILE%\AppData\Local\Microsoft\WindowsApps;C:\Tools' /f >/dev/null ;;
esac
echo "Path before:             $(path)"
w t-install.exe /S; echo "Path after install:      $(path)"
w t-install.exe /S; echo "Path after a second one: $(path)"
for key in 'Software\Classes\Directory\shell\EtherPK\command' 'Software\Classes\Directory\Background\shell\EtherPK\command' 'Software\RegisteredApplications' 'Software\Classes\.md\OpenWithProgids' 'Software\Classes\.pdf\OpenWithProgids'; do
    echo "HKCU\\$key:"; w reg query "HKCU\\$key" 2>/dev/null | tr -d '\r' | grep REG_ || echo '    (none)'
done
w t-uninstall.exe /S; w 'C:\EtherPK Test\u.exe' /S '_?=C:\EtherPK Test'
# Wine answers before the uninstaller has written.
sleep 5
echo "Path after uninstall:    $(path)"
w reg query 'HKCU\Software\Classes\Directory\shell\EtherPK' >/dev/null 2>&1 && echo 'Folder verb: left' || echo 'Folder verb: removed'
w reg query 'HKCU\Software\RegisteredApplications' /v EtherPK >/dev/null 2>&1 && echo 'Default apps entry: left' || echo 'Default apps entry: removed'
wineserver -k
RUN
(cd "$work" && nix shell nixpkgs#wineWowPackages.stable -c bash run.sh "$case_name" 2>&1 | grep -v '^evaluation warning\|SDL3')
