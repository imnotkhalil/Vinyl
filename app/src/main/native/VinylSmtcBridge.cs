using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;
using Windows.Media;
using Windows.Storage;
using Windows.Storage.Streams;

[assembly: AssemblyTitle("Vinyl")]
[assembly: AssemblyDescription("Vinyl")]
[assembly: AssemblyProduct("Vinyl")]
[assembly: AssemblyCompany("Vinyl")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: AssemblyFileVersion("1.1.0.0")]

namespace VinylSmtcBridge
{
    [ComImport]
    [Guid("ddb0472d-c911-4a1f-86d9-dc3d71a95f5a")]
    [InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
    internal interface ISystemMediaTransportControlsInterop
    {
        [PreserveSig]
        int GetForWindow(
            IntPtr appWindow,
            [In] ref Guid riid,
            [MarshalAs(UnmanagedType.IUnknown)] out object mediaTransportControl
        );
    }

    internal sealed class HiddenSmtcWindow : NativeWindow
    {
        private const int WM_ACTIVATE = 0x0006;
        private readonly Action _onActivate;

        public HiddenSmtcWindow(string title, Action onActivate)
        {
            _onActivate = onActivate;
            var cp = new CreateParams
            {
                Caption = title,
                X = -32000,
                Y = -32000,
                Width = 1,
                Height = 1,
                Style = unchecked((int)0x80000000), // WS_POPUP (never shown)
                ExStyle = 0x00000080 // WS_EX_TOOLWINDOW (hidden from Alt-Tab & Taskbar)
            };
            CreateHandle(cp);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_ACTIVATE && m.WParam != IntPtr.Zero)
            {
                try { _onActivate(); } catch { }
            }
            base.WndProc(ref m);
        }
    }

    internal static class Program
    {
        private const int RO_INIT_SINGLETHREADED = 0;

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

        [DllImport("combase.dll", PreserveSig = true)]
        private static extern int RoInitialize(int initType);

        [DllImport("combase.dll", PreserveSig = true)]
        private static extern int WindowsCreateString(
            [MarshalAs(UnmanagedType.LPWStr)] string sourceString,
            int length,
            out IntPtr hstring
        );

        [DllImport("combase.dll", PreserveSig = true)]
        private static extern int WindowsDeleteString(IntPtr hstring);

        [DllImport("combase.dll", PreserveSig = true)]
        private static extern int RoGetActivationFactory(
            IntPtr activatableClassId,
            [In] ref Guid iid,
            [MarshalAs(UnmanagedType.IUnknown)] out object factory
        );

        private static readonly object StdoutLock = new object();
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 1024 * 1024 };
        private static StreamWriter _stdout;
        private static SystemMediaTransportControls _smtc;
        private static HiddenSmtcWindow _window;
        private static SynchronizationContext _uiCtx;
        private static string _lastCoverPath = "";
        private static long _updateSeq = 0;

        private static void Emit(string eventName, string detail = null)
        {
            lock (StdoutLock)
            {
                try
                {
                    if (_stdout == null) return;
                    if (string.IsNullOrEmpty(detail))
                    {
                        _stdout.WriteLine("{\"event\":\"" + eventName + "\"}");
                    }
                    else
                    {
                        _stdout.WriteLine(Json.Serialize(new Dictionary<string, object>
                        {
                            { "event", eventName },
                            { "detail", detail }
                        }));
                    }
                    _stdout.Flush();
                }
                catch
                {
                    // stdout closed
                }
            }
        }

        private static void RegisterAumidMetadata(string aumid, string displayName, string iconPath)
        {
            try
            {
                using (var key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\AppUserModelId\" + aumid))
                {
                    if (key != null)
                    {
                        key.SetValue("DisplayName", displayName, RegistryValueKind.String);
                        if (!string.IsNullOrEmpty(iconPath) && File.Exists(iconPath))
                        {
                            key.SetValue("IconUri", iconPath, RegistryValueKind.String);
                        }
                        key.SetValue("IconBackgroundColor", "0", RegistryValueKind.String);
                    }
                }
            }
            catch
            {
                // Ignore if registry is locked down
            }
        }

        private static SystemMediaTransportControls CreateSmtcForWindow(IntPtr hwnd)
        {
            const string className = "Windows.Media.SystemMediaTransportControls";
            IntPtr hstring;
            int hr = WindowsCreateString(className, className.Length, out hstring);
            if (hr < 0) Marshal.ThrowExceptionForHR(hr);
            try
            {
                Guid interopIid = new Guid("ddb0472d-c911-4a1f-86d9-dc3d71a95f5a");
                object factoryObj;
                hr = RoGetActivationFactory(hstring, ref interopIid, out factoryObj);
                if (hr < 0) Marshal.ThrowExceptionForHR(hr);

                var interop = (ISystemMediaTransportControlsInterop)factoryObj;
                Guid smtcIid = new Guid("99fa3ff4-1742-42a6-902e-087d41f965ec");
                object smtcObj;
                hr = interop.GetForWindow(hwnd, ref smtcIid, out smtcObj);
                if (hr < 0) Marshal.ThrowExceptionForHR(hr);

                return (SystemMediaTransportControls)smtcObj;
            }
            finally
            {
                WindowsDeleteString(hstring);
            }
        }

        private static void ApplyUpdate(Dictionary<string, object> payload)
        {
            if (_smtc == null) return;
            long seq = Interlocked.Increment(ref _updateSeq);

            try
            {
                string title = payload.ContainsKey("title") && payload["title"] != null ? Convert.ToString(payload["title"]) : "";
                string artist = payload.ContainsKey("artist") && payload["artist"] != null ? Convert.ToString(payload["artist"]) : "";
                string album = payload.ContainsKey("album") && payload["album"] != null ? Convert.ToString(payload["album"]) : "";
                string status = payload.ContainsKey("status") && payload["status"] != null ? Convert.ToString(payload["status"]) : "paused";
                string coverPath = payload.ContainsKey("coverPath") && payload["coverPath"] != null ? Convert.ToString(payload["coverPath"]) : "";
                bool clear = payload.ContainsKey("clear") && payload["clear"] is bool && (bool)payload["clear"];

                if (clear)
                {
                    _lastCoverPath = "";
                    _smtc.PlaybackStatus = MediaPlaybackStatus.Closed;
                    _smtc.DisplayUpdater.ClearAll();
                    _smtc.DisplayUpdater.Update();
                    _smtc.IsEnabled = false;
                    return;
                }

                _smtc.IsEnabled = true;
                _smtc.IsPlayEnabled = true;
                _smtc.IsPauseEnabled = true;
                _smtc.IsNextEnabled = true;
                _smtc.IsPreviousEnabled = true;
                _smtc.IsStopEnabled = true;

                if (status == "playing")
                    _smtc.PlaybackStatus = MediaPlaybackStatus.Playing;
                else if (status == "stopped")
                    _smtc.PlaybackStatus = MediaPlaybackStatus.Stopped;
                else
                    _smtc.PlaybackStatus = MediaPlaybackStatus.Paused;

                var updater = _smtc.DisplayUpdater;
                updater.Type = MediaPlaybackType.Music;
                updater.MusicProperties.Title = string.IsNullOrEmpty(title) ? "Vinyl" : title;
                updater.MusicProperties.Artist = artist ?? "";
                updater.MusicProperties.AlbumTitle = album ?? "";

                if (string.IsNullOrEmpty(coverPath))
                {
                    if (!string.IsNullOrEmpty(_lastCoverPath))
                    {
                        _lastCoverPath = "";
                        updater.Thumbnail = null;
                    }
                    updater.Update();
                    return;
                }

                if (string.Equals(coverPath, _lastCoverPath, StringComparison.OrdinalIgnoreCase))
                {
                    updater.Update();
                    return;
                }

                // Publish text & state immediately, then attach crisp original HD cover file via WinRT StorageFile
                updater.Update();

                if (File.Exists(coverPath))
                {
                    try
                    {
                        var op = StorageFile.GetFileFromPathAsync(coverPath);
                        op.Completed = (asyncInfo, asyncStatus) =>
                        {
                            if (asyncStatus != Windows.Foundation.AsyncStatus.Completed) return;
                            try
                            {
                                StorageFile file = asyncInfo.GetResults();
                                _uiCtx.Post(_ =>
                                {
                                    if (Interlocked.Read(ref _updateSeq) != seq || _smtc == null) return;
                                    try
                                    {
                                        _lastCoverPath = coverPath;
                                        var u2 = _smtc.DisplayUpdater;
                                        u2.Type = MediaPlaybackType.Music;
                                        u2.MusicProperties.Title = string.IsNullOrEmpty(title) ? "Vinyl" : title;
                                        u2.MusicProperties.Artist = artist ?? "";
                                        u2.MusicProperties.AlbumTitle = album ?? "";
                                        u2.Thumbnail = RandomAccessStreamReference.CreateFromFile(file);
                                        u2.Update();
                                    }
                                    catch { }
                                }, null);
                            }
                            catch { }
                        };
                    }
                    catch
                    {
                        // Ignore unreadable cover file
                    }
                }
            }
            catch (Exception ex)
            {
                Emit("error", ex.Message);
            }
        }

        private static void ApplyTimeline(Dictionary<string, object> payload)
        {
            if (_smtc == null) return;
            try
            {
                double durationSec = payload.ContainsKey("duration") ? Convert.ToDouble(payload["duration"]) : 0;
                double positionSec = payload.ContainsKey("position") ? Convert.ToDouble(payload["position"]) : 0;
                if (durationSec <= 0 || double.IsNaN(durationSec) || double.IsInfinity(durationSec)) return;
                if (double.IsNaN(positionSec) || double.IsInfinity(positionSec)) positionSec = 0;
                positionSec = Math.Max(0, Math.Min(durationSec, positionSec));

                var timeline = new SystemMediaTransportControlsTimelineProperties
                {
                    StartTime = TimeSpan.Zero,
                    MinSeekTime = TimeSpan.Zero,
                    EndTime = TimeSpan.FromSeconds(durationSec),
                    MaxSeekTime = TimeSpan.FromSeconds(durationSec),
                    Position = TimeSpan.FromSeconds(positionSec)
                };
                _smtc.UpdateTimelineProperties(timeline);
            }
            catch
            {
                // Timeline properties optional on older shells
            }
        }

        [STAThread]
        public static int Main(string[] args)
        {
            _stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };

            string aumid = "com.vinyl.desktop";
            string displayName = "Vinyl";
            string iconPath = "";

            for (int i = 0; i < args.Length - 1; i++)
            {
                if (args[i] == "--aumid") aumid = args[++i];
                else if (args[i] == "--name") displayName = args[++i];
                else if (args[i] == "--icon") iconPath = args[++i];
            }

            RegisterAumidMetadata(aumid, displayName, iconPath);
            SetCurrentProcessExplicitAppUserModelID(aumid);
            RoInitialize(RO_INIT_SINGLETHREADED);

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            _uiCtx = new WindowsFormsSynchronizationContext();
            SynchronizationContext.SetSynchronizationContext(_uiCtx);

            try
            {
                _window = new HiddenSmtcWindow(displayName, () => Emit("focus"));
                _smtc = CreateSmtcForWindow(_window.Handle);
                _smtc.IsEnabled = false;
                _smtc.ButtonPressed += (sender, e) =>
                {
                    switch (e.Button)
                    {
                        case SystemMediaTransportControlsButton.Play:
                            Emit("play");
                            break;
                        case SystemMediaTransportControlsButton.Pause:
                            Emit("pause");
                            break;
                        case SystemMediaTransportControlsButton.Stop:
                            Emit("pause");
                            break;
                        case SystemMediaTransportControlsButton.Next:
                            Emit("next");
                            break;
                        case SystemMediaTransportControlsButton.Previous:
                            Emit("prev");
                            break;
                    }
                };
                _smtc.PlaybackPositionChangeRequested += (sender, e) =>
                {
                    Emit("seek", e.RequestedPlaybackPosition.TotalSeconds.ToString("F3", System.Globalization.CultureInfo.InvariantCulture));
                };
            }
            catch (Exception ex)
            {
                Emit("init-error", ex.Message);
                return 1;
            }

            Emit("ready");

            var readerThread = new Thread(() =>
            {
                try
                {
                    using (var stdin = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8))
                    {
                        string line;
                        while ((line = stdin.ReadLine()) != null)
                        {
                            line = line.Trim();
                            if (line.Length == 0) continue;
                            Dictionary<string, object> msg = null;
                            try
                            {
                                msg = Json.Deserialize<Dictionary<string, object>>(line);
                            }
                            catch
                            {
                                continue;
                            }
                            if (msg == null || !msg.ContainsKey("cmd")) continue;
                            string cmd = Convert.ToString(msg["cmd"]);
                            if (cmd == "quit") break;
                            if (cmd == "update")
                            {
                                _uiCtx.Post(_ => ApplyUpdate(msg), null);
                            }
                            else if (cmd == "timeline")
                            {
                                _uiCtx.Post(_ => ApplyTimeline(msg), null);
                            }
                        }
                    }
                }
                catch
                {
                    // stdin closed -> exit cleanly
                }
                finally
                {
                    _uiCtx.Post(_ =>
                    {
                        try
                        {
                            if (_smtc != null)
                            {
                                _smtc.IsEnabled = false;
                                _smtc.DisplayUpdater.ClearAll();
                                _smtc.DisplayUpdater.Update();
                            }
                        }
                        catch { }
                        Application.ExitThread();
                    }, null);
                }
            })
            {
                IsBackground = true
            };
            readerThread.Start();

            Application.Run();
            try { if (_window != null) _window.DestroyHandle(); } catch { }
            return 0;
        }
    }
}
