import { useState } from "react";
import {
  HeartPulse,
  Eye,
  EyeOff,
  LogIn,
  ArrowUpRight,
  Baby,
} from "lucide-react";
import { useOperator } from "./Identity";
import { useTask } from "../state/resources";
import { useWords } from "../state/locale";
import { Field, Failure } from "../interface/Elements";
import { SignInGallery } from "./SignInGallery";
import "./sign-in.css";
export default function SignInScreen() {
  const { say, language, choose } = useWords(),
    { signIn } = useOperator(),
    attempt = useTask();
  const [credentials, setCredentials] = useState({
      username: "",
      password: "",
    }),
    [passwordVisible, setPasswordVisible] = useState(false);
  return (
    <main className="mc-signin">
      <div className="mc-signin-layout">
        <SignInGallery />
        <section className="mc-signin-form">
          <select
            className="mc-signin-language"
            aria-label={say("Ngôn ngữ", "Language")}
            value={language}
            onChange={(e) => choose(e.target.value as "vi" | "en")}
          >
            <option value="vi">Tiếng Việt</option>
            <option value="en">English</option>
          </select>
          <div className="mc-signin-content">
            <div className="mc-brand">
              <HeartPulse size={26} />
              <div><strong>Sức Khỏe Trẻ Em</strong><small>{say("Hệ thống phân tích dữ liệu", "Data analysis system")}</small></div>
            </div>
            <h1>{say("Đăng nhập", "Sign in")}</h1>
            <p className="mc-signin-intro">{say("Sử dụng tài khoản đã được cấp để tiếp tục.", "Continue with your assigned account.")}</p>
            <form
              aria-label={say("Đăng nhập hệ thống", "System sign in")}
              onSubmit={(event) => {
                event.preventDefault();
                void attempt.perform(() =>
                  signIn(credentials.username, credentials.password),
                );
              }}
            >
              <Field label={say("Tên đăng nhập", "Username")}>
                <input
                  required
                  autoComplete="username"
                  autoFocus
                  value={credentials.username}
                  onChange={(e) =>
                    setCredentials({ ...credentials, username: e.target.value })
                  }
                />
              </Field>
              <Field label={say("Mật khẩu", "Password")}>
                <div className="mc-password">
                  <input
                    required
                    autoComplete="current-password"
                    type={passwordVisible ? "text" : "password"}
                    value={credentials.password}
                    onChange={(e) =>
                      setCredentials({
                        ...credentials,
                        password: e.target.value,
                      })
                    }
                  />
                  <button
                    type="button"
                    aria-label={
                      passwordVisible
                        ? say("Ẩn mật khẩu", "Hide password")
                        : say("Hiện mật khẩu", "Show password")
                    }
                    aria-pressed={passwordVisible}
                    onClick={() => setPasswordVisible(!passwordVisible)}
                  >
                    {passwordVisible ? <EyeOff size={19} /> : <Eye size={19} />}
                  </button>
                </div>
              </Field>
              <Failure error={attempt.error} />
              <button className="mc-primary" disabled={attempt.busy}>
                <LogIn size={18} />
                {attempt.busy
                  ? say("Đang đăng nhập…", "Signing in…")
                  : say("Đăng nhập", "Sign in")}
              </button>
            </form>
            <a className="mc-parent-entry" href="/phu-huynh">
              <Baby size={18} />
              {say("Trang dành cho phụ huynh", "Parent portal")}
              <ArrowUpRight size={17} />
            </a>
          </div>
        </section>
      </div>
    </main>
  );
}
