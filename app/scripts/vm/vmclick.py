"""Click in the VM: vmclick.py X Y [VM]. Uses VirtualBox's COM API (IMouse)."""
import sys, time
import win32com.client
x, y = int(sys.argv[1]), int(sys.argv[2])
name = sys.argv[3] if len(sys.argv) > 3 else "MarkmillClean"
vbox = win32com.client.Dispatch("VirtualBox.VirtualBox")
session = win32com.client.Dispatch("VirtualBox.Session")
machine = vbox.FindMachine(name)
machine.LockMachine(session, 1)  # LockType_Shared
try:
    mouse = session.Console.Mouse
    mouse.PutMouseEventAbsolute(x, y, 0, 0, 0)
    time.sleep(0.3)
    mouse.PutMouseEventAbsolute(x, y, 0, 0, 1)
    time.sleep(0.15)
    mouse.PutMouseEventAbsolute(x, y, 0, 0, 0)
    print("clicked", x, y)
finally:
    session.UnlockMachine()
