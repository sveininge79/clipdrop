ManifestDPIAware true

!macro customInit
  ; Ensure any running ClipDrop tray instance exits before upgrading so the new version launches cleanly
  nsExec::ExecToLog 'taskkill /F /IM ClipDrop.exe /T'
!macroend

!macro customInstall
  ; Register Windows Explorer right-click menu for all files
  WriteRegStr HKCU "Software\Classes\*\shell\ClipDrop" "" "Send to ClipDrop"
  WriteRegStr HKCU "Software\Classes\*\shell\ClipDrop" "MUIVerb" "Send to ClipDrop"
  WriteRegStr HKCU "Software\Classes\*\shell\ClipDrop" "Icon" '"$INSTDIR\ClipDrop.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ClipDrop" "MultiSelectModel" "Document"
  WriteRegStr HKCU "Software\Classes\*\shell\ClipDrop\command" "" '"$INSTDIR\ClipDrop.exe" --send "%1"'

  ; Prioritize Windows Explorer right-click menu for image file types
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\ClipDrop" "" "Send to ClipDrop"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\ClipDrop" "MUIVerb" "Send to ClipDrop"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\ClipDrop" "Icon" '"$INSTDIR\ClipDrop.exe",0'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\ClipDrop" "MultiSelectModel" "Document"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\ClipDrop\command" "" '"$INSTDIR\ClipDrop.exe" --send "%1"'
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'taskkill /F /IM ClipDrop.exe /T'
  DeleteRegKey HKCU "Software\Classes\*\shell\ClipDrop"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\image\shell\ClipDrop"
!macroend
