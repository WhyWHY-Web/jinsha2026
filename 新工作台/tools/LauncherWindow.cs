using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Forms = System.Windows.Forms;

internal sealed class LauncherWindow
{
    private readonly string package, state, marker, log;
    private readonly EventWaitHandle show;
    private readonly Window window;
    private readonly System.Windows.Application app;
    private readonly Forms.NotifyIcon tray;
    private readonly DispatcherTimer activation, health;
    private WindowsLauncher.LocalService service;
    private Task starting;
    private bool quitting, checking;
    private DateTime startedAt, lastSummary = DateTime.MinValue;
    private static readonly Brush Green = new SolidColorBrush(Color.FromRgb(24, 106, 88));
    private static readonly Brush Amber = new SolidColorBrush(Color.FromRgb(184, 106, 20));

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref int value, int size);

    internal LauncherWindow(string package, string state, string marker, string log, EventWaitHandle show)
    {
        this.package = package; this.state = state; this.marker = marker; this.log = log; this.show = show;
        app = new System.Windows.Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Jinsha.Launcher.xaml"))
            window = (Window)XamlReader.Load(stream);
        using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Jinsha.Launcher.ico"))
            window.Icon = System.Windows.Media.Imaging.BitmapFrame.Create(stream,
                System.Windows.Media.Imaging.BitmapCreateOptions.None, System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
        window.SourceInitialized += delegate
        {
            int rounded = 2;
            DwmSetWindowAttribute(new WindowInteropHelper(window).Handle, 33, ref rounded, sizeof(int));
        };
        // Fit small laptop screens while keeping the entire panel reachable.
        window.Loaded += delegate
        {
            Rect available = SystemParameters.WorkArea;
            double originalWidth = window.Width, originalHeight = window.Height;
            double scale = Math.Min(1, Math.Min((available.Width - 32) / originalWidth, (available.Height - 32) / originalHeight));
            if (scale < 1)
            {
                window.MinWidth = 0; window.MinHeight = 0;
                ((FrameworkElement)window.Content).LayoutTransform = new ScaleTransform(scale, scale);
                window.Width = originalWidth * scale; window.Height = originalHeight * scale;
                window.Left = available.Left + (available.Width - window.Width) / 2;
                window.Top = available.Top + (available.Height - window.Height) / 2;
            }
        };
        Find<FrameworkElement>("TitleBar").MouseLeftButtonDown += delegate(object sender, System.Windows.Input.MouseButtonEventArgs e)
        {
            if (e.OriginalSource is TextBlock || e.OriginalSource == sender) window.DragMove();
        };
        Click("MinimizeButton", delegate { window.WindowState = WindowState.Minimized; });
        Click("CloseButton", delegate { window.Close(); });
        Click("StartButton", async delegate { await Open("/"); });
        Click("BriefReviewButton", async delegate { await Open("/?board=study&mode=recovery&pane=meeting"); });
        Click("MeetingCardButton", async delegate { await Open("/?board=study&mode=recovery&pane=meeting"); });
        Click("DemoGuideButton", async delegate { await Open("/?board=study&mode=recovery&pane=meeting&demo=1"); });
        Click("DemoModeButton", async delegate { await Open("/?board=study&mode=recovery&pane=meeting&demo=1"); });
        Click("ComplianceButton", async delegate { await Open("/?scene=methods&dataTab=compliance"); });
        Click("ComplianceHeroButton", async delegate { await Open("/?scene=methods&dataTab=compliance"); });
        Click("ComplianceCardButton", async delegate { await Open("/?scene=methods&dataTab=compliance"); });
        Click("MonitoringButton", async delegate { await Open("/?scene=overview"); });
        Click("EcologyButton", async delegate { await Open("/?scene=ecology"); });
        Click("DataButton", async delegate { await Open("/?scene=methods"); });
        Click("ResultsButton", async delegate { await Open("/?scene=results"); });
        Click("AlgorithmButton", async delegate { await Open("/?scene=methods&dataTab=algorithms"); });
        Click("FieldButton", async delegate { await Open("/?scene=methods&dataTab=field"); });
        Click("AgentButton", async delegate { await Open("/?scene=ecology&assistant=1"); });
        Click("DirectoryButton", delegate { Shell(state); });
        Click("CopyButton", delegate { if (service != null) { Clipboard.SetText(WindowsLauncher.Address(service.Port)); Text("FooterDetail", "本机服务地址已复制"); } });
        Click("RestartButton", async delegate { if (!Busy && !checking) { Stop(); await Open("/"); } });
        Click("DiagnosticsButton", async delegate { await Diagnose(); });
        Click("StopButton", delegate { Stop(); });
        Click("QuitButton", async delegate { await Quit(); });
        Click("WebsiteButton", delegate { Shell("https://whywhy-web.github.io/jinsha2026/"); });
        Click("LogButton", delegate
        {
            try
            {
                if (service != null) service.FlushLog();
                if (!File.Exists(log)) File.WriteAllText(log, "尚未启动本机服务。", Encoding.UTF8);
                Shell(log);
            }
            catch (Exception error) { Status("日志暂不可读", error.Message, Amber); }
        });
        string metadata = Path.Combine(package, "BUILD.json");
        if (!File.Exists(metadata)) metadata = Path.Combine(package, "dist", "RELEASE.json");
        if (!File.Exists(metadata)) metadata = Path.Combine(package, "package.json");
        if (File.Exists(metadata))
        {
            string release = File.ReadAllText(metadata);
            Match version = Regex.Match(release, "\"version\"\\s*:\\s*\"([^\"]+)\"");
            Match commit = Regex.Match(release, "\"gitCommit\"\\s*:\\s*\"([0-9a-f]{40})\"");
            if (version.Success) Text("VersionText", "本机版  /  v" + version.Groups[1].Value +
                (commit.Success ? " · " + commit.Groups[1].Value.Substring(0, 8) : ""));
        }
        tray = new Forms.NotifyIcon { Text = WindowsLauncher.Title, Icon = System.Drawing.Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location), Visible = true };
        var menu = new Forms.ContextMenuStrip();
        menu.Items.Add("显示启动面板", null, delegate { Show(); });
        menu.Items.Add("打开工作台（流域总览）", null, async delegate { await Open("/"); });
        menu.Items.Add("打开森林会审（AI 简报复核）", null, async delegate { await Open("/?board=study&mode=recovery&pane=meeting"); });
        menu.Items.Add("开启 3 分钟连续实录导引", null, async delegate { await Open("/?board=study&mode=recovery&pane=meeting&demo=1"); });
        menu.Items.Add("赛项合规与指标核对", null, async delegate { await Open("/?scene=methods&dataTab=compliance"); });
        menu.Items.Add("查看已存成果", null, async delegate { await Open("/?scene=results"); });
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add("退出并停止服务", null, async delegate { await Quit(); });
        tray.ContextMenuStrip = menu;
        tray.DoubleClick += delegate { Show(); };
        activation = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(300) };
        activation.Tick += delegate { if (show.WaitOne(0)) Show(); };
        health = new DispatcherTimer { Interval = TimeSpan.FromSeconds(5) };
        health.Tick += async delegate { await CheckHealth(); };
        window.Closing += delegate(object sender, System.ComponentModel.CancelEventArgs e)
        {
            if (quitting) return;
            e.Cancel = true;
            if (Busy || service != null) window.Hide();
            else window.Dispatcher.BeginInvoke(new Action(async delegate { await Quit(); }));
        };
    }

    private bool Busy { get { return starting != null && !starting.IsCompleted; } }
    private T Find<T>(string name) where T : class { return (T)window.FindName(name); }
    private void Text(string name, string value) { Find<TextBlock>(name).Text = value; }
    private void Click(string name, RoutedEventHandler action) { Find<Button>(name).Click += action; }
    private void Status(string title, string detail, Brush color)
    {
        Text("StatusText", title); Text("StatusDetail", detail);
        Find<TextBlock>("StatusText").Foreground = color;
        Find<System.Windows.Shapes.Ellipse>("StatusDot").Fill = color;
    }
    private void Controls(bool enabled)
    {
        foreach (string name in new [] { "StartButton", "DemoModeButton", "ComplianceHeroButton", "BriefReviewButton", "DemoGuideButton", "ComplianceButton", "MeetingCardButton", "ComplianceCardButton", "MonitoringButton", "EcologyButton", "DataButton", "ResultsButton", "AlgorithmButton", "FieldButton", "AgentButton" })
            Find<Button>(name).IsEnabled = enabled;
        Find<Button>("StopButton").IsEnabled = enabled && service != null;
        Find<Button>("RestartButton").IsEnabled = enabled && service != null;
        Find<Button>("CopyButton").IsEnabled = enabled && service != null;
        Find<ProgressBar>("Progress").Visibility = enabled ? Visibility.Collapsed : Visibility.Visible;
    }
    private void Show()
    {
        if (quitting) return;
        window.Show(); window.WindowState = WindowState.Normal; window.Activate();
    }
    private void Shell(string target)
    {
        try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception error) { Status("暂时无法打开", error.Message, Amber); Show(); }
    }

    private async Task Start()
    {
        Controls(false);
        Text("StartLabel", "正在准备研究环境…"); Text("ServiceCheck", "正在启动");
        Text("DataCheck", "等待校验"); Text("PageCheck", "等待校验");
        Status("启动中", "正在启动本机服务，请稍候。", Green);
        WindowsLauncher.LocalService candidate = null;
        try
        {
            candidate = await Task.Run(delegate { return WindowsLauncher.StartService(package, state, log); });
            if (quitting) return;
            Text("ServiceCheck", "已连接"); Text("DataCheck", "正在校验"); Text("PageCheck", "正在校验");
            Status("校验中", "正在核对页面资源、研究资料与成果接口。", Green);
            await Task.Run(delegate { WindowsLauncher.VerifyWorkbench(WindowsLauncher.Address(candidate.Port)); });
            if (quitting) return;
            File.WriteAllText(marker, candidate.Port.ToString(CultureInfo.InvariantCulture) + " " + candidate.Instance, Encoding.ASCII);
            service = candidate; candidate = null;
            startedAt = DateTime.Now; lastSummary = DateTime.MinValue;
            Text("AddressText", WindowsLauncher.Address(service.Port));
            Text("DataCheck", "校验通过"); Text("PageCheck", "校验通过"); Text("StartLabel", "进入工作台");
            Text("ActionHint", "收起面板后服务继续运行 · 从托盘可随时返回");
            Status("运行中", WindowsLauncher.Address(service.Port) + "  ·  本机环境已就绪", Green);
        }
        catch (Exception error)
        {
            if (candidate != null) { candidate.Dispose(); candidate = null; }
            Text("ServiceCheck", "未就绪"); Text("DataCheck", "未完成校验"); Text("PageCheck", "未完成校验");
            Text("StartLabel", "重新启动工作台");
            Status("启动未完成", error.Message, Amber);
            try { File.AppendAllText(log, Environment.NewLine + error, Encoding.UTF8); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            Show();
        }
        finally
        {
            if (candidate != null) candidate.Dispose();
            Controls(true);
        }
    }

    private async Task Open(string path)
    {
        if (quitting || Busy || checking) return;
        if (service != null && service.Exited) Stop();
        if (service == null)
        {
            starting = Start();
            await starting;
        }
        if (quitting || service == null) return;
        bool ready = await CheckHealth();
        if (quitting || service == null) return;
        if (!ready) { Show(); return; }
        WindowsLauncher.OpenBrowser(service.Port, path);
    }

    private async Task<bool> CheckHealth()
    {
        if (checking || Busy || service == null || quitting) return false;
        checking = true;
        var selected = service;
        try
        {
            bool ready = await Task.Run(delegate { return WindowsLauncher.IsReady(selected.Port, selected.Instance); });
            if (service != selected || quitting) return false;
            if (selected.Exited)
            {
                Stop();
                Status("服务已停止", "本机服务意外退出，可重新启动。详细原因见启动日志。", Amber);
                Show();
            }
            else if (!ready)
            {
                Text("ServiceCheck", "连接异常");
                Status("连接待恢复", "本机服务暂未响应，可稍后重试或停止后重新启动。", Amber);
            }
            else
            {
                Text("ServiceCheck", "已连接");
                Status("运行中", WindowsLauncher.Address(selected.Port) + "  ·  本机环境已就绪", Green);
                Text("RuntimeClock", (DateTime.Now - startedAt).ToString(@"hh\:mm\:ss"));
                if ((DateTime.Now - lastSummary).TotalSeconds >= 30)
                {
                    lastSummary = DateTime.Now;
                    try
                    {
                        string summary = await Task.Run(delegate { return WindowsLauncher.LauncherStatus(selected.Port); });
                        if (service != selected || quitting) return false;
                        Text("StationCount", Stat(summary, "stationCount")); Text("RevisionCount", Stat(summary, "amendmentCount"));
                        Text("DataFreshness", Stat(summary, "needsReview") + " / " + Stat(summary, "sourcesCount") + " 类待核查");
                    }
                    catch (Exception) { Text("DataFreshness", "读取失败，请核查来源"); }
                }
            }
            return ready && service != null;
        }
        finally { checking = false; }
    }

    private void Stop()
    {
        if (Busy) return;
        if (service != null) { service.Dispose(); service = null; }
        File.Delete(marker);
        Text("ServiceCheck", "未启动"); Text("DataCheck", "启动时校验"); Text("PageCheck", "启动时校验");
        Text("StartLabel", "启动并进入工作台");
        Text("RuntimeClock", "未启动"); Text("AddressText", "服务地址将在启动后显示");
        Text("StationCount", "—"); Text("RevisionCount", "—"); Text("DataFreshness", "启动后读取");
        Text("ActionHint", "启动后在默认浏览器打开 · 关闭网页后服务继续运行");
        Status("待启动", "本机服务已停止，已保存的成果会保留。", Green);
        Controls(true);
    }

    private static string Stat(string json, string key)
    {
        Match match = Regex.Match(json, "\"" + key + "\"\\s*:\\s*(\\d+)");
        return match.Success ? match.Groups[1].Value : "—";
    }

    private async Task Diagnose()
    {
        if (Busy || checking) return;
        string result = "当前尚未启动本机服务。点击启动后可检查服务身份、首页、脚本、样式和数据接口。";
        var selected = service;
        if (selected != null)
        {
            Text("FooterDetail", "正在核查服务身份与页面 / 数据接口…");
            try
            {
                await Task.Run(delegate {
                    if (!WindowsLauncher.IsReady(selected.Port, selected.Instance)) throw new InvalidOperationException("服务身份或健康检查未通过。");
                    WindowsLauncher.VerifyWorkbench(WindowsLauncher.Address(selected.Port));
                });
                if (service != selected || quitting) return;
                result = "服务身份、首页、脚本、样式、项目站台账、生态选项与成果接口检查通过。\r\n\r\n" + WindowsLauncher.Address(selected.Port)
                    + "\r\n\r\n外部资料的新鲜度仍以数据管理中的来源状态为准。";
            }
            catch (Exception error) { result = "诊断未通过：" + error.Message; }
        }
        if (quitting) return;
        Text("FooterDetail", "运行诊断已完成");
        var content = new TextBox { Text = result + "\r\n\r\n产品目录\r\n" + package + "\r\n\r\n用户资料\r\n" + state + "\r\n\r\n启动日志\r\n" + log,
            IsReadOnly = true, TextWrapping = TextWrapping.Wrap, VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            Background = new SolidColorBrush(Color.FromRgb(255, 255, 255)), Foreground = new SolidColorBrush(Color.FromRgb(23, 35, 38)), Padding = new Thickness(22), BorderThickness = new Thickness(0), FontSize = 14 };
        new Window { Owner = window, Title = "金沙江 · 运行诊断", Width = 620, Height = 450, WindowStartupLocation = WindowStartupLocation.CenterOwner, Content = content }.ShowDialog();
    }

    internal static void VerifyLayout(string output)
    {
        Window preview;
        using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Jinsha.Launcher.xaml")) preview = (Window)XamlReader.Load(stream);
        foreach (string name in new [] { "StartButton", "DemoModeButton", "ComplianceHeroButton", "BriefReviewButton", "DemoGuideButton", "ComplianceButton", "MeetingCardButton", "ComplianceCardButton", "AlgorithmButton", "FieldButton", "AgentButton", "RestartButton", "DiagnosticsButton", "DirectoryButton", "StationCount", "DataFreshness", "RuntimeClock", "AddressText" })
            if (preview.FindName(name) == null) throw new InvalidOperationException("启动器缺少控件 " + name);
        var surface = (FrameworkElement)preview.Content;
        surface.Measure(new Size(preview.Width, preview.Height)); surface.Arrange(new Rect(0,0,preview.Width,preview.Height)); surface.UpdateLayout();
        var bitmap = new RenderTargetBitmap((int)preview.Width, (int)preview.Height, 96, 96, PixelFormats.Pbgra32); bitmap.Render(surface);
        var encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using (var file = File.Create(output)) encoder.Save(file);
        preview.Close();
    }

    private async Task Quit()
    {
        if (quitting) return;
        quitting = true;
        window.Hide(); activation.Stop(); health.Stop();
        if (starting != null) await starting;
        // Health requests finish before disposing their process handle.
        while (checking) await Task.Delay(50);
        Stop();
        window.Close(); app.Shutdown();
    }

    internal void Run()
    {
        try { activation.Start(); health.Start(); app.Run(window); }
        finally
        {
            activation.Stop(); health.Stop();
            if (service != null) service.Dispose();
            tray.Visible = false; tray.ContextMenuStrip.Dispose(); tray.Icon.Dispose(); tray.Dispose();
        }
    }
}
