import { createElement as h } from "react";
import toast from "react-hot-toast";

/** The app's one kind of message (App.tsx draws them): a title, and a second line when there is more to say. */
const content = (title: string, message?: string) => (message ? h("span", null, h("strong", { className: "block font-semibold" }, title), message) : title);

export const showSuccess = (title: string, message?: string) => void toast.success(content(title, message));
export const showError = (title: string, message?: string) => void toast.error(content(title, message));

const messages = { showSuccess, showError };
export const useToast = () => messages;
