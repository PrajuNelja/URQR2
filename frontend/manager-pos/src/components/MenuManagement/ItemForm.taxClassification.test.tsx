// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ItemForm } from "./ItemForm";

afterEach(() => cleanup());

describe("ItemForm tax classification", () => {
  it("records explicit HSN and GST data in the saved item", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <ItemForm
        categories={[{ id: "cat-mains", name: "South meals" }]}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText(/Item Name/i), "Taxed South Meal");
    await user.type(screen.getByLabelText(/Price/i), "123");
    await user.type(screen.getByLabelText(/HSN \/ SAC/i), "996331");
    await user.selectOptions(screen.getByLabelText(/Tax Classification/i), "GST");
    await user.selectOptions(screen.getByLabelText(/Category/i), "cat-mains");
    await user.click(screen.getByRole("button", { name: "Save Item" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        hsnSac: "996331",
        taxClassification: "GST",
        taxDataStatus: "RECORDED",
      }),
    );
  });

  it("keeps an unclassified zero-rate item flagged as missing tax data", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <ItemForm
        categories={[{ id: "cat-mains", name: "South meals" }]}
        initialValues={{ gstPercent: 0, cgstRate: 0, sgstRate: 0, vatRate: 0 }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText(/Item Name/i), "Unclassified Meal");
    await user.type(screen.getByLabelText(/Price/i), "123");
    await user.selectOptions(screen.getByLabelText(/Category/i), "cat-mains");
    await user.click(screen.getByRole("button", { name: "Save Item" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        taxClassification: "UNKNOWN",
        taxDataStatus: "MISSING",
      }),
    );
  });
});
