// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";

import { PhotoSlides } from "../components/shared/photo-slides";

afterEach(cleanup);

const slides = [
  { src: "/images/auth/ube-lumpia-boxes.webp", position: "object-center" },
  { src: "/images/auth/ube-lumpia.webp", position: "object-center" },
  { src: "/images/auth/ube-jam-toast.webp", position: "object-center" },
];

describe("PhotoSlides", () => {
  test("renders every photo as a decorative crossfade slide, hidden from assistive tech", () => {
    const { container } = render(<PhotoSlides slides={slides} sizes="45vw" />);
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.getAttribute("aria-hidden")).toBe("true");

    const images = wrapper.querySelectorAll("img");
    expect(images).toHaveLength(3);
    images.forEach((image) => {
      expect(image.getAttribute("alt")).toBe("");
      expect(image.className).toContain("brand-slide");
    });
    expect(images[0].style.animationDelay).toBe("0s");
    expect(images[1].style.animationDelay).toBe("-12s");
  });
});
