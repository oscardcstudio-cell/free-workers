# Tâche planifiée FccServer : le proxy gratuit (fcc-server) tourne dès l'ouverture de session.
# Raison d'être : rien ne le démarrait avec la machine, et un process lancé par le tick de
# l'orchestrateur meurt avec la tâche qui l'a lancé. Le tick fait donc `schtasks /Run /TN FccServer`.
# Lancer une fois : powershell -NoProfile -File scripts\register-fcc-server.ps1
$u = "$env:USERDOMAIN\$env:USERNAME"
$a = New-ScheduledTaskAction -Execute (Join-Path $PSScriptRoot "fcc-server.cmd")
$t = New-ScheduledTaskTrigger -AtLogOn -User $u
$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$p = New-ScheduledTaskPrincipal -UserId $u -LogonType Interactive
Register-ScheduledTask -TaskName FccServer -Action $a -Trigger $t -Settings $s -Principal $p -Force | Select-Object TaskName, State
