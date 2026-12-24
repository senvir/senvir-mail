import { DEMO_PASSWORD } from "../protocol";
import { useDemoText } from "../text";

/** 需要输管理员密码的地方，输入框下面写出演示密码："演示密码：xxxx" */
export function DemoPasswordHint() {
  const text = useDemoText();
  return (
    <>
      {text.passwordHint}
      <span className="meta-text text-foreground">{DEMO_PASSWORD}</span>
    </>
  );
}
