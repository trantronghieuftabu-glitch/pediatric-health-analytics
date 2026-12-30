"""Graduation Windows launcher. Tk stays on the main thread."""
from __future__ import annotations

import ctypes
from pathlib import Path
from queue import Empty, Queue
import os
import sys
from threading import Thread
import tkinter as tk
from tkinter import messagebox, ttk
import webbrowser

from lifecycle import Controller, LaunchError, Settings, instance_mutex


VERSION = "1.0.0"
WEBSITE = "http://127.0.0.1:5173/"
BG = "#f2f8f5"
WHITE = "#ffffff"
INK = "#17332b"
MUTED = "#4e6d62"
GREEN = "#157855"
PALE = "#e1f1e9"
LABELS = {
    "sql": "SQL Server", "database": "Database v028", "backend": "Backend · 8000", "frontend": "Frontend · 5173",
    "trees": "Extra Trees", "count": "Weather AI Count V2",
}


def configuration():
    if len(sys.argv) == 3 and sys.argv[1] == "--config":
        return Path(sys.argv[2]).resolve()
    if getattr(sys, "frozen", False):
        directory = Path(sys.executable).resolve().parent
        candidate = directory / "launcher.json"
        return candidate if candidate.is_file() else directory.parent / "launcher.json"
    return Path(__file__).resolve().with_name("launcher.json")


class Launcher:
    def __init__(self, window, settings):
        self.window = window
        self.settings = settings
        self.events = Queue()
        self.busy = False
        self.close_requested = False
        self.running = False
        self.logs = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "GraduationLauncher" / (
            "logs" if settings.database == "Graduation_PediatricHealth" else "qa-logs"
        )
        self.controller = Controller(settings, self.logs, lambda key, text: self.events.put((key, text)))
        self.values = {name: tk.StringVar(value="Chưa kiểm tra") for name in LABELS}
        self.message = tk.StringVar(value="Sẵn sàng khởi động trên máy này.")
        window.title("Graduation")
        window.geometry("620x505")
        window.minsize(575, 480)
        window.configure(bg=BG)
        window.protocol("WM_DELETE_WINDOW", self.close)
        icon = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent)) / "assets" / "graduation.ico"
        if icon.is_file():
            window.iconbitmap(str(icon))
        self._layout()
        window.after(100, self._consume)
        self.start_button.focus_set()

    def _layout(self):
        style = ttk.Style(self.window)
        style.theme_use("clam")
        style.configure("Launch.TButton", font=("Segoe UI", 10, "bold"), padding=(13, 9), borderwidth=0,
                        foreground=WHITE, background=GREEN)
        style.map("Launch.TButton", background=[("disabled", PALE), ("active", "#0e6144")],
                  foreground=[("disabled", MUTED)])
        style.configure("Secondary.TButton", font=("Segoe UI", 10), padding=(12, 8), borderwidth=0,
                        foreground=INK, background=PALE)
        style.map("Secondary.TButton", background=[("active", "#cce6d8")], foreground=[("disabled", "#789287")])
        frame = tk.Frame(self.window, background=BG, padx=24, pady=18)
        frame.pack(expand=True, fill="both")
        mast = tk.Frame(frame, background=BG)
        mast.pack(fill="x", pady=(0, 17))
        tk.Label(mast, text="GRADUATION", bg=BG, fg=INK, font=("Segoe UI", 24, "bold")).grid(row=0, column=0, sticky="w")
        tk.Label(mast, text=VERSION, bg=PALE, fg=GREEN, font=("Segoe UI", 9, "bold"), padx=10, pady=4).grid(row=0, column=1, sticky="e")
        tk.Label(mast, text="Pediatric Health Analytics", bg=BG, fg=MUTED, font=("Segoe UI", 11)).grid(row=1, column=0, sticky="w")
        mast.columnconfigure(0, weight=1)

        status = tk.Frame(frame, bg=WHITE, padx=14, pady=6, highlightbackground="#d6e8df", highlightthickness=1)
        status.pack(fill="x")
        status.columnconfigure(1, weight=1)
        self.status_labels = {}
        for index, (key, name) in enumerate(LABELS.items()):
            row = index * 2
            if index:
                tk.Frame(status, height=1, bg="#edf4ef").grid(row=row - 1, column=0, columnspan=2, sticky="ew")
            tk.Label(status, text=name, font=("Segoe UI", 10, "bold"), fg=INK, bg=WHITE).grid(row=row, column=0, sticky="w", pady=6)
            self.status_labels[key] = tk.Label(status, textvariable=self.values[key], font=("Segoe UI", 10), fg=MUTED, bg=WHITE)
            self.status_labels[key].grid(row=row, column=1, sticky="e", pady=6)

        toolbar = tk.Frame(frame, bg=BG)
        toolbar.pack(fill="x", pady=(14, 7))
        self.start_button = ttk.Button(toolbar, text="Khởi động hệ thống", style="Launch.TButton", command=self.start)
        self.start_button.pack(side="left")
        self.open_button = ttk.Button(toolbar, text="Mở website", style="Secondary.TButton", command=self.open_website,
                                      state="disabled")
        self.open_button.pack(side="left", padx=7)
        self.stop_button = ttk.Button(toolbar, text="Dừng hệ thống", style="Secondary.TButton", command=self.stop,
                                      state="disabled")
        self.stop_button.pack(side="left")

        footer = tk.Frame(frame, bg=BG)
        footer.pack(fill="x", side="bottom")
        ttk.Button(footer, text="Thoát", style="Secondary.TButton", command=self.close).pack(side="right")
        ttk.Button(footer, text="Xem nhật ký", style="Secondary.TButton", command=self.open_logs).pack(side="right", padx=8)
        note = tk.Label(frame, textvariable=self.message, bg=BG, fg=MUTED, justify="left", font=("Segoe UI", 9), wraplength=545)
        note.pack(anchor="w", fill="x", pady=(1, 6))

    def _work(self, mode, callback):
        self.busy = True
        self._buttons()

        def run():
            try:
                callback()
                self.events.put(("done", mode))
            except LaunchError as exc:
                self.events.put(("error", str(exc)))
            except (OSError, RuntimeError) as exc:
                self.events.put(("error", f"Không thể hoàn tất tác vụ ({type(exc).__name__}). Kiểm tra nhật ký."))

        Thread(target=run, daemon=True).start()

    def _buttons(self):
        self.start_button.configure(state="disabled" if self.busy else "normal")
        self.open_button.configure(state="normal" if self.running and not self.busy else "disabled")
        self.stop_button.configure(state="normal" if not self.busy and self.controller.owned else "disabled")

    def _consume(self):
        try:
            while True:
                key, value = self.events.get_nowait()
                if key in self.values:
                    self.values[key].set(value)
                    self.status_labels[key].configure(fg="#a53e3e" if value.startswith("Lỗi") else MUTED)
                elif key == "message":
                    self.message.set(value)
                elif key == "done":
                    self.busy = False
                    if self.close_requested:
                        if self.controller.owned:
                            self.stop()
                        else:
                            self.window.destroy()
                            return
                        continue
                    self.running = value == "start" or self.controller.reused == {"backend", "frontend"}
                    if value == "start":
                        self.message.set("Hệ thống sẵn sàng tại 127.0.0.1:5173.")
                        self.open_website()
                    else:
                        self.message.set("Đã dừng các tiến trình do launcher khởi động.")
                    self._buttons()
                elif key == "error":
                    self.busy = False
                    self.message.set(value)
                    if self.close_requested:
                        if self.controller.owned:
                            self.stop()
                        else:
                            self.window.destroy()
                            return
                    self._buttons()
        except Empty:
            pass
        self.window.after(100, self._consume)

    def start(self):
        if self.busy:
            return
        self.message.set("Đang kiểm tra cổng và môi trường…")
        self._work("start", self.controller.start)

    def open_website(self):
        def open_now():
            if self.controller.ready():
                if not webbrowser.open(WEBSITE):
                    self.events.put(("message", f"Mở thủ công tại {WEBSITE}"))
            else:
                self.events.put(("message", "Website chưa sẵn sàng. Hãy kiểm tra trạng thái hệ thống."))
        Thread(target=open_now, daemon=True).start()

    def open_logs(self):
        os.startfile(self.logs)

    def stop(self):
        if not self.busy:
            self._work("stop", self.controller.stop)

    def close(self):
        if self.busy:
            self.close_requested = True
            self.message.set("Sẽ thoát khi tác vụ hiện tại hoàn tất an toàn.")
        elif self.controller.owned:
            self.close_requested = True
            self.stop()
        else:
            self.window.destroy()


def main():
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Graduation.PediatricHealthAnalytics.Launcher.1")
    window = tk.Tk()
    window.withdraw()
    try:
        handle = instance_mutex()
        settings = Settings.load(configuration())
        Launcher(window, settings)
    except (LaunchError, OSError) as exc:
        messagebox.showerror("Graduation", str(exc), parent=window)
        window.destroy()
        return
    window.deiconify()
    window.mainloop()
    ctypes.windll.kernel32.CloseHandle(ctypes.c_void_p(handle))


if __name__ == "__main__":
    main()
