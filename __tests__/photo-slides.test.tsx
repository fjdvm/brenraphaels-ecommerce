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

describe("PhotoSlides carousel", () => {
  test("slides a track of the photos plus a copy of the first, so the loop is seamless", () => {
    const four = [...slides, { src: "/images/careers/team.jpg", position: "object-center" }];
    const { container } = render(<PhotoSlides slides={four} sizes="650px" effect="slide" />);
    const track = container.querySelector(".photo-carousel-track") as HTMLElement;
    expect(track).toBeTruthy();

    const images = track.querySelectorAll("img");
    expect(images).toHaveLength(5);
    expect(images[4].getAttribute("src")).toBe(images[0].getAttribute("src"));
  });
});
