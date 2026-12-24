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
  WriteRegStr HKCU "Software\Classes\*\shell\ClipDrop\command" "" '"$INSTDIR\ClipDrop.exe" --send "%1"'

  ; Prioritize Windows Explorer right-click menu for image file types
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\ClipDrop" "" "Send to ClipDrop"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\ClipDrop" "MUIVerb" "Send to ClipDrop"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\ClipDrop" "Icon" '"$INSTDIR\ClipDrop.exe",0'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\image\shell\ClipDrop\command" "" '"$INSTDIR\ClipDrop.exe" --send "%1"'

  ; Allow inbound LAN connections on Private networks (multi-server port range + mDNS)
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="ClipDrop Local Server"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="ClipDrop Local Server" dir=in action=allow protocol=TCP localport=47821-47840 profile=private'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="ClipDrop mDNS"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="ClipDrop mDNS" dir=in action=allow protocol=UDP localport=5353 profile=private'
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'taskkill /F /IM ClipDrop.exe /T'
  DeleteRegKey HKCU "Software\Classes\*\shell\ClipDrop"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\image\shell\ClipDrop"
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="ClipDrop Local Server"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="ClipDrop mDNS"'
!macroend
