using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Vinyl.AppleMusic
{
    internal static class NativeWin32
    {
        internal const int SW_SHOWMAXIMIZED = 3;
        internal const int SW_RESTORE = 9;

        [DllImport("user32.dll")]
        internal static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        internal static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        internal static extern bool BringWindowToTop(IntPtr hWnd);
    }

    internal static class NavigationPolicy
    {
        private static readonly string[] Hosts =
        {
            "music.apple.com",
            "account.apple.com",
            "appleid.apple.com",
            "idmsa.apple.com",
            "icloud.com",
            "iforgot.apple.com",
            "gsa.apple.com"
        };

        internal static bool Allows(string address, bool allowBlank = false)
        {
            if (allowBlank && address == "about:blank") return true;
            if (!Uri.TryCreate(address, UriKind.Absolute, out var uri) || uri.Scheme != "https" || uri.UserInfo.Length != 0 || uri.Port != 443)
                return false;
            foreach (var host in Hosts)
            {
                if (uri.Host.Equals(host, StringComparison.OrdinalIgnoreCase) ||
                    uri.Host.EndsWith("." + host, StringComparison.OrdinalIgnoreCase))
                    return true;
            }
            return false;
        }

        internal static bool IsMusicOrigin(string address) =>
            Uri.TryCreate(address, UriKind.Absolute, out var uri) &&
            uri.Scheme == "https" &&
            uri.Host.Equals("music.apple.com", StringComparison.OrdinalIgnoreCase) &&
            uri.Port == 443 &&
            uri.UserInfo.Length == 0;

        internal static string SafeLocation(string address) =>
            Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.Scheme == "https"
                ? uri.GetLeftPart(UriPartial.Path)
                : "about:blank";
    }

    internal sealed class JsonLineProtocol
    {
        private readonly JavaScriptSerializer json = new JavaScriptSerializer
        {
            MaxJsonLength = 16 * 1024 * 1024,
            RecursionLimit = 100
        };
        private readonly StreamWriter output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false))
        {
            AutoFlush = true
        };
        private readonly object gate = new object();

        internal string Encode(object value)
        {
            lock (gate) return json.Serialize(value);
        }

        internal Dictionary<string, object> Decode(string value)
        {
            lock (gate) return json.Deserialize<Dictionary<string, object>>(value);
        }

        internal void Send(object value)
        {
            lock (gate) output.WriteLine(json.Serialize(value));
        }

        internal void Reply(string id, object data = null, string error = null)
        {
            var result = new Dictionary<string, object> { ["id"] = id, ["ok"] = error == null };
            if (error == null) result["data"] = data;
            else result["error"] = error;
            Send(result);
        }

        internal void Read(Action<Dictionary<string, object>> receive, Action eof)
        {
            try
            {
                using (var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false), false, 8192))
                {
                    var line = new StringBuilder();
                    var block = new char[8192];
                    int count;
                    while ((count = input.Read(block, 0, block.Length)) > 0)
                    {
                        for (var index = 0; index < count; index++)
                        {
                            if (block[index] == '\n')
                            {
                                var text = line.ToString().Trim();
                                line.Clear();
                                if (text.Length > 0)
                                {
                                    try { receive(Decode(text)); }
                                    catch (ArgumentException) { }
                                    catch (InvalidOperationException) { }
                                }
                            }
                            else
                            {
                                line.Append(block[index]);
                                if (line.Length > 512 * 1024) return;
                            }
                        }
                    }
                }
            }
            catch (IOException) { }
            finally { eof(); }
        }

        internal static string Text(Dictionary<string, object> value, string key) =>
            value != null && value.TryGetValue(key, out var raw) ? raw as string : null;
    }

    internal sealed class WebViewHost : Form
    {
        private sealed class Evaluation
        {
            internal string Nonce;
            internal int Generation;
        }

        // WinForms WebView2 mirrors Form.Visible into CoreWebView2Controller.IsVisible, causing Chromium
        // to defer media loading (`prerender::DeferMediaLoad`) on hidden pages that never played media.
        // Pinning controller.IsVisible = true while starting playback lets MusicKit acquire DRM license
        // AND buffer audio seamlessly while keeping the native window hidden off-taskbar.
        private sealed class PinnableWebView2 : WebView2
        {
            internal static readonly FieldInfo ControllerField =
                typeof(WebView2).GetField("_coreWebView2Controller", BindingFlags.Instance | BindingFlags.NonPublic);
            internal bool Pinned;

            internal void ApplyVisibility()
            {
                if (!(ControllerField?.GetValue(this) is CoreWebView2Controller controller)) return;
                var visible = Pinned || Visible;
                if (controller.IsVisible != visible) controller.IsVisible = visible;
            }

            protected override void OnVisibleChanged(EventArgs e)
            {
                base.OnVisibleChanged(e);
                ApplyVisibility();
            }

            protected override void OnHandleCreated(EventArgs e)
            {
                base.OnHandleCreated(e);
                ApplyVisibility();
            }
        }

        private readonly NativeCompanion owner;
        private readonly bool isMain;
        private readonly PinnableWebView2 browser = new PinnableWebView2 { Dock = DockStyle.Fill, Visible = false };
        private readonly Label loadingBanner = new Label
        {
            Dock = DockStyle.Fill,
            Text = "正在加载 Apple Music 官方登录页...\n请稍候片刻，完成后将自动同步您的账号与曲库",
            TextAlign = ContentAlignment.MiddleCenter,
            ForeColor = Color.FromArgb(220, 226, 236),
            BackColor = Color.FromArgb(18, 21, 26),
            Font = new Font("Microsoft YaHei UI", 13f, FontStyle.Regular)
        };
        private readonly Dictionary<string, Evaluation> evaluations = new Dictionary<string, Evaluation>();
        private int generation;
        private ulong activeNavigation;
        private ulong controlledNavigation;
        private string navigationRequest;
        private TaskCompletionSource<bool> navigationDone;
        private bool replacing;
        private Timer topMostDropTimer;

        internal bool Ready { get; private set; }
        internal bool WebViewReady => browser.CoreWebView2 != null;
        internal CoreWebView2 Core => browser.CoreWebView2;

        internal WebViewHost(NativeCompanion runtime, bool main)
        {
            owner = runtime;
            isMain = main;
            Text = "Apple Music 官方登录 - Vinyl";
            ClientSize = new Size(1200, 800);
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(18, 21, 26);
            Controls.Add(browser);
            Controls.Add(loadingBanner);
            loadingBanner.BringToFront();
            FormClosing += OnFormClosing;
            FormClosed += (_, __) => owner.Closed(this);
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (isMain && !owner.IsStopping && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                owner.UserHidLoginWindow();
            }
        }

        internal void ShowToForeground()
        {
            ShowInTaskbar = true;
            if (!Visible)
            {
                WindowState = FormWindowState.Maximized;
                Show();
            }
            else if (WindowState == FormWindowState.Minimized)
            {
                NativeWin32.ShowWindow(Handle, NativeWin32.SW_RESTORE);
                WindowState = FormWindowState.Maximized;
            }
            NativeWin32.ShowWindow(Handle, NativeWin32.SW_SHOWMAXIMIZED);
            TopMost = true;
            NativeWin32.SetForegroundWindow(Handle);
            NativeWin32.BringWindowToTop(Handle);
            Activate();
            BringToFront();

            // Keep TopMost for 280ms so Windows finishes raising the window above Vinyl before dropping TopMost
            if (topMostDropTimer == null)
            {
                topMostDropTimer = new Timer { Interval = 280 };
                topMostDropTimer.Tick += (_, __) =>
                {
                    topMostDropTimer.Stop();
                    if (!IsDisposed) TopMost = false;
                };
            }
            topMostDropTimer.Stop();
            topMostDropTimer.Start();
        }

        internal async Task Initialize(CoreWebView2Environment environment)
        {
            var _wh = Handle;
            var _bh = browser.Handle;
            await browser.EnsureCoreWebView2Async(environment);
            browser.Visible = true;
            browser.BringToFront();
            if (isMain && PinnableWebView2.ControllerField == null)
                owner.Protocol.Send(new { @event = "diagnostic", code = "visibility-pin-unavailable" });
            Core.Settings.AreHostObjectsAllowed = false;
            Core.Settings.AreDevToolsEnabled = false;
            Core.Settings.IsStatusBarEnabled = false;
            Core.Settings.IsWebMessageEnabled = true;
            Core.NavigationStarting += NavigationStarting;
            Core.NavigationCompleted += NavigationCompleted;
            Core.NewWindowRequested += NewWindow;
            Core.WindowCloseRequested += (_, __) =>
            {
                if (isMain) owner.UserHidLoginWindow();
                else Close();
            };
            Core.ProcessFailed += (_, __) =>
            {
                owner.Protocol.Send(new { @event = "diagnostic", code = "process-failed" });
                owner.Stop();
            };
            if (isMain) Core.WebMessageReceived += PageMessage;
            browser.ApplyVisibility();
        }

        internal void KeepVisible(bool active)
        {
            browser.Pinned = active;
            browser.ApplyVisibility();
        }

        private void Document()
        {
            if (isMain && WebViewReady)
            {
                owner.Protocol.Send(new
                {
                    @event = "document",
                    generation,
                    ready = Ready,
                    url = NavigationPolicy.SafeLocation(Core.Source)
                });
            }
        }

        private void NavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs args)
        {
            if (!NavigationPolicy.Allows(args.Uri, true))
            {
                args.Cancel = true;
                return;
            }
            activeNavigation = args.NavigationId;
            if (navigationRequest != null) controlledNavigation = args.NavigationId;
            replacing = false;
            Ready = false;
            generation++;
            Document();
            foreach (var id in evaluations.Keys.ToArray()) owner.Protocol.Reply(id, error: "stale-document");
            evaluations.Clear();
        }

        private void NavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs args)
        {
            if (args.NavigationId != activeNavigation ||
                (replacing && args.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled))
                return;
            Ready = args.IsSuccess;
            if (loadingBanner.Visible) loadingBanner.Visible = false;
            Document();
            if (navigationRequest != null && args.NavigationId == controlledNavigation)
            {
                owner.Protocol.Reply(navigationRequest, new { url = NavigationPolicy.SafeLocation(Core.Source) }, args.IsSuccess ? null : "navigation-failed");
                navigationRequest = null;
                controlledNavigation = 0;
                navigationDone?.TrySetResult(args.IsSuccess);
                navigationDone = null;
            }
        }

        internal Task Navigate(string id, string address)
        {
            if (!WebViewReady || !NavigationPolicy.Allows(address, true) || navigationRequest != null)
            {
                owner.Protocol.Reply(id, error: !WebViewReady ? "not-ready" : "invalid-request");
                return Task.CompletedTask;
            }
            replacing = true;
            Core.Stop();
            navigationRequest = id;
            controlledNavigation = 0;
            navigationDone = new TaskCompletionSource<bool>();
            var task = navigationDone.Task;
            try
            {
                Core.Navigate(address);
            }
            catch
            {
                navigationRequest = null;
                navigationDone = null;
                owner.Protocol.Reply(id, error: "navigation-failed");
                return Task.CompletedTask;
            }
            return task;
        }

        internal async Task Evaluate(string id, string expression)
        {
            if (!WebViewReady || !Ready || !NavigationPolicy.IsMusicOrigin(Core.Source) || expression == null || Encoding.UTF8.GetByteCount(expression) > 256 * 1024)
            {
                owner.Protocol.Reply(id, error: "not-ready");
                return;
            }
            if (evaluations.Count >= 32)
            {
                owner.Protocol.Reply(id, error: "busy");
                return;
            }
            var bytes = new byte[16];
            using (var random = RandomNumberGenerator.Create()) random.GetBytes(bytes);
            var nonce = BitConverter.ToString(bytes).Replace("-", "");
            evaluations[id] = new Evaluation { Nonce = nonce, Generation = generation };
            var encode = new Func<object, string>(owner.Protocol.Encode);
            var script =
                "(async()=>{const p={channel:'vinyl-eval',id:" + encode(id) + ",nonce:" + encode(nonce) + "};" +
                "try{p.result=await (0,eval)(" + encode(expression) + ");p.completed=true;}" +
                "catch(err){p.completed=false;p.err=err&&err.message?String(err.message):String(err||'eval-error');}" +
                "window.chrome.webview.postMessage(p);})()";
            try
            {
                await Core.ExecuteScriptAsync(script);
            }
            catch
            {
                if (evaluations.Remove(id)) owner.Protocol.Reply(id, error: "evaluation-failed");
            }
        }

        private void PageMessage(object sender, CoreWebView2WebMessageReceivedEventArgs args)
        {
            if (!WebViewReady || !Ready || !NavigationPolicy.IsMusicOrigin(args.Source) || !NavigationPolicy.IsMusicOrigin(Core.Source))
                return;
            try
            {
                if (args.WebMessageAsJson.Length > 12 * 1024 * 1024) return;
                var value = owner.Protocol.Decode(args.WebMessageAsJson);
                var id = JsonLineProtocol.Text(value, "id");
                if (JsonLineProtocol.Text(value, "channel") != "vinyl-eval" ||
                    id == null ||
                    !evaluations.TryGetValue(id, out var expected) ||
                    expected.Generation != generation ||
                    JsonLineProtocol.Text(value, "nonce") != expected.Nonce)
                    return;

                evaluations.Remove(id);
                if (value.TryGetValue("completed", out var completed) && completed is bool valid && valid)
                {
                    value.TryGetValue("result", out var result);
                    owner.Protocol.Reply(id, result);
                }
                else
                {
                    var errText = JsonLineProtocol.Text(value, "err") ?? "evaluation-failed";
                    owner.Protocol.Reply(id, error: errText);
                }
            }
            catch (ArgumentException) { }
        }

        private async void NewWindow(object sender, CoreWebView2NewWindowRequestedEventArgs args)
        {
            args.Handled = true;
            if (!NavigationPolicy.Allows(args.Uri, true) || !owner.WantsWindowsVisible || !owner.Windows.Any(w => w.Visible))
                return;
            var deferral = args.GetDeferral();
            WebViewHost popup = null;
            try
            {
                popup = new WebViewHost(owner, false);
                owner.Windows.Add(popup);
                await popup.Initialize(Core.Environment);
                args.NewWindow = popup.Core;
                if (owner.WantsWindowsVisible)
                {
                    popup.ShowToForeground();
                }
            }
            catch
            {
                popup?.Close();
            }
            finally
            {
                deferral.Complete();
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                topMostDropTimer?.Dispose();
                browser.Dispose();
                loadingBanner.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    internal sealed class NativeCompanion : ApplicationContext
    {
        internal readonly JsonLineProtocol Protocol = new JsonLineProtocol();
        internal readonly List<WebViewHost> Windows = new List<WebViewHost>();
        internal bool WantsWindowsVisible { get; private set; }
        internal bool IsStopping => closing;

        private readonly string profile;
        private readonly bool showOnStart;
        private FileStream profileLock;
        private WebViewHost main;
        private bool closing;
        private int queued;

        internal NativeCompanion(string path, bool showImmediately)
        {
            profile = path;
            showOnStart = showImmediately;
        }

        internal async Task Start()
        {
            try
            {
                Directory.CreateDirectory(profile);
                profileLock = new FileStream(
                    Path.Combine(profile, "native.lock"),
                    FileMode.OpenOrCreate,
                    FileAccess.ReadWrite,
                    FileShare.None
                );
                main = new WebViewHost(this, true);
                Windows.Add(main);
                var _h = main.Handle;

                // Start listening to parent stdin IMMEDIATELY and pop window instantly if requested for login!
                _ = Task.Run(() => Protocol.Read(Queue, () => Post(Stop)));
                if (showOnStart)
                {
                    WantsWindowsVisible = true;
                    main.ShowToForeground();
                }
                Protocol.Send(new { @event = "started", engine = "WebView2" });

                var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
                var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(profile, "WebView2"), options);
                await main.Initialize(environment);
                Protocol.Send(new { @event = "diagnostic", code = "environment-ready" });
                main.Core.Navigate("https://music.apple.com/");
            }
            catch (Exception ex)
            {
                Protocol.Send(new { @event = "diagnostic", code = "environment-failed", detail = ex.Message });
                Protocol.Send(new { @event = "runtime-unavailable" });
                Stop();
            }
        }

        internal void UserHidLoginWindow()
        {
            WantsWindowsVisible = false;
            foreach (var window in Windows.ToArray())
            {
                if (window == main)
                {
                    window.Hide();
                    window.ShowInTaskbar = false;
                }
                else
                {
                    window.Close();
                }
            }
            Protocol.Send(new { @event = "login-window-closed" });
        }

        private void Post(Action action)
        {
            if (!closing && main != null && !main.IsDisposed) main.BeginInvoke(action);
        }

        private void Queue(Dictionary<string, object> request)
        {
            if (request == null) return;
            if (System.Threading.Interlocked.Increment(ref queued) > 48)
            {
                Post(Stop);
                return;
            }
            Post(async () =>
            {
                try { await Handle(request); }
                finally { System.Threading.Interlocked.Decrement(ref queued); }
            });
        }

        private async Task Handle(Dictionary<string, object> request)
        {
            var id = JsonLineProtocol.Text(request, "id");
            if (id == null || !Regex.IsMatch(id, "^[a-zA-Z0-9_-]{1,64}$")) return;
            try
            {
                switch (JsonLineProtocol.Text(request, "operation"))
                {
                    case "show":
                        WantsWindowsVisible = true;
                        foreach (var window in Windows.ToArray())
                        {
                            window.ShowToForeground();
                        }
                        Protocol.Reply(id, new { });
                        break;
                    case "hide":
                        WantsWindowsVisible = false;
                        foreach (var window in Windows.ToArray())
                        {
                            if (window == main)
                            {
                                window.Hide();
                                window.ShowInTaskbar = false;
                            }
                            else
                            {
                                window.Close();
                            }
                        }
                        Protocol.Reply(id, new { });
                        break;
                    case "keepVisible":
                        main.KeepVisible(request.TryGetValue("active", out var active) && active is bool pinned && pinned);
                        Protocol.Reply(id, new { });
                        break;
                    case "navigate":
                        await main.Navigate(id, JsonLineProtocol.Text(request, "url"));
                        break;
                    case "evaluate":
                        await main.Evaluate(id, JsonLineProtocol.Text(request, "expression"));
                        break;
                    case "clear":
                        if (!main.WebViewReady || !main.Ready || main.Core.Source != "about:blank")
                        {
                            Protocol.Reply(id, error: "invalid-request");
                            break;
                        }
                        foreach (var popup in Windows.Where(w => w != main).ToArray()) popup.Close();
                        await main.Core.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.AllProfile);
                        Protocol.Reply(id, new { });
                        break;
                    case "quit":
                        Protocol.Reply(id, new { });
                        Stop();
                        break;
                    default:
                        Protocol.Reply(id, error: "invalid-request");
                        break;
                }
            }
            catch (Exception ex)
            {
                Protocol.Reply(id, error: ex.Message ?? "request-failed");
            }
        }

        internal void Closed(WebViewHost window)
        {
            Windows.Remove(window);
            if (window == main) Stop();
        }

        internal void Stop()
        {
            if (closing) return;
            closing = true;
            try
            {
                foreach (var window in Windows.ToArray())
                {
                    try { window.Dispose(); } catch { }
                }
                Windows.Clear();
            }
            finally
            {
                profileLock?.Dispose();
                ExitThread();
            }
        }

        [STAThread]
        private static void Main(string[] arguments)
        {
            var profile = arguments
                .FirstOrDefault(v => v.StartsWith("--profile=", StringComparison.Ordinal))
                ?.Substring(10);
            if (string.IsNullOrWhiteSpace(profile) || !Path.IsPathRooted(profile)) return;
            var showOnStart = arguments.Any(v => v == "--show-on-start");
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            var context = new NativeCompanion(profile, showOnStart);
            EventHandler firstIdle = null;
            firstIdle = async (_, __) =>
            {
                Application.Idle -= firstIdle;
                await context.Start();
            };
            Application.Idle += firstIdle;
            Application.Run(context);
        }
    }
}
