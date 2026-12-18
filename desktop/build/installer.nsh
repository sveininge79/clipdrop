!macro customInstall
  WriteRegStr HKCU "Software\Classes\*\shell\ClipDrop" "" "Send to ClipDrop"
  WriteRegStr HKCU "Software\Classes\*\shell\ClipDrop" "Icon" "$INSTDIR\ClipDrop.exe,0"
  WriteRegStr HKCU "Software\Classes\*\shell\ClipDrop\command" "" '"$INSTDIR\ClipDrop.exe" --send "%1"'
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\*\shell\ClipDrop"
!macroend
