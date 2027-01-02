// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ItemForm } from "./ItemForm";

afterEach(() => cleanup());

const categories = [{ id: "cat-mains", name: "South meals" }];

describe("ItemForm optional chain analytics SKU", () => {
  it("saves a valid item when the optional SKU is empty", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    render(<ItemForm categories={categories} onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/Item Name/i), "South Indian Meal");
    await user.type(screen.getByLabelText(/Price/i), "123");
    await user.selectOptions(screen.getByLabelText(/Category/i), "cat-mains");
    await user.click(screen.getByRole("button", { name: "Save Item" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "South Indian Meal",
        pricePaise: 12300,
        categoryId: "cat-mains",
      }),
    );
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("canonicalSku");
    expect(screen.queryByText(/expected string, received undefined/i)).not.toBeInTheDocument();
  });

  it("includes a supplied SKU in the saved item", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    render(<ItemForm categories={categories} onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/Item Name/i), "South Indian Meal");
    await user.type(screen.getByLabelText(/Chain analytics SKU/i), "SOUTH-MEAL");
    await user.type(screen.getByLabelText(/Price/i), "123");
    await user.selectOptions(screen.getByLabelText(/Category/i), "cat-mains");
    await user.click(screen.getByRole("button", { name: "Save Item" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ canonicalSku: "SOUTH-MEAL" }),
    );
  });
});
